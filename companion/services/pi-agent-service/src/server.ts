/**
 * HTTP server for pi-agent-service
 *
 * Reason: Replaced stdin/stdout JSON-RPC with HTTP because:
 * 1. stdin closes immediately on Windows (pipe buffering issue)
 * 2. HTTP is debuggable with curl, no Mutex deadlocks
 * 3. SSE enables real-time streaming of agent events to frontend
 * 4. Matches the RapidOCR sidecar pattern already in this codebase
 */

import { Hono } from "hono";
import { cors } from "hono/cors";
import { streamSSE } from "hono/streaming";
import { serve } from "@hono/node-server";
import { chatModel, getAgent, requireApiKey, resetAgent, stopAgent } from "./agent.js";
import { runTask } from "./run-task.js";
import { buildLiveScreenSummary } from "./tools/screen-context-summary.js";
import { getEmbeddingWorkerStatus } from "./embedding-worker.js";
import { getTimelineStatus } from "./timeline/worker.js";
import { releaseForeground } from "./tools/engine-client.js";
import { toUiEvent } from "./ui-events.js";
import type { AgentEvent } from "@mariozechner/pi-agent-core";

const app = new Hono();

// Reason: the Chat view talks to this server straight from the Tauri webview
// (so it can read the event stream as it happens), and a webview is a browser
// origin. Only the app's own origins are allowed — this is a loopback service
// that can drive the desktop, so "any website" must not be able to call it.
app.use(
	"*",
	cors({
		origin: (origin) => {
			if (!origin) return origin;
			const allowed =
				origin === "http://tauri.localhost" ||
				origin === "https://tauri.localhost" ||
				origin === "tauri://localhost" ||
				/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin);
			return allowed ? origin : null;
		},
		allowMethods: ["GET", "POST", "OPTIONS"],
		allowHeaders: ["Content-Type"],
	}),
);

// ── Health check ────────────────────────────────────────────────
app.get("/health", (c) => {
	return c.json({ status: "ok", version: "0.2.0" });
});

// ── Memory status ───────────────────────────────────────────────
// Reason: the embedding worker stalled at tree 3 of 370 and failed silently for
// weeks — nobody could tell without opening the SQLite file by hand. Anything
// that can quietly stop working needs somewhere to say so.
//   curl http://127.0.0.1:3040/memory/status
app.get("/memory/status", (c) => {
	try {
		return c.json({
			timeline: getTimelineStatus(),
			embeddings: getEmbeddingWorkerStatus(),
		});
	} catch (err) {
		return c.json(
			{ error: err instanceof Error ? err.message : String(err) },
			500,
		);
	}
});

// ── Agent status ────────────────────────────────────────────────
app.get("/status", (c) => {
	try {
		const agent = getAgent();
		const state = agent.state;
		return c.json({
			isStreaming: state.isStreaming,
			messageCount: state.messages.length,
			hasError: !!state.error,
			error: state.error ? String(state.error) : null,
		});
	} catch (err) {
		return c.json({ error: String(err) }, 500);
	}
});

// ── Chat (SSE streaming) ───────────────────────────────────────
app.post("/chat", async (c) => {
	const body = (await c.req.json().catch(() => ({}))) as {
		message?: string;
		conversationId?: string;
	};

	if (!body.message) {
		return c.json({ error: "message is required" }, 400);
	}

	const agent = getAgent();
	const conversationId = body.conversationId ?? "default";
	const userMessage = body.message;

	// Reason: Pre-attach a compact window summary so the LLM already knows
	// what apps are open without calling list_windows. Saves one full API
	// round trip (~500-2000ms). Zero cost — just string concatenation from SQLite.
	// Inspired by chat.rs which pre-attached OCR context to every message.
	const screenSummary = await buildLiveScreenSummary();
	const augmentedMessage = screenSummary
		? `${userMessage}\n\n${screenSummary}`
		: userMessage;

	return streamSSE(c, async (stream) => {
		// Reason: Subscribe to agent events and forward each as an SSE event.
		// The frontend (or Rust) can process these for real-time UI updates.
		const unsubscribe = agent.subscribe((event: AgentEvent) => {
			// Reason: send the trimmed form — see ui-events.ts. The raw events
			// carry whole UIA trees and would flood the window.
			const ui = toUiEvent(event);
			if (!ui) return;
			stream.writeSSE({
				event: "agent_event",
				data: JSON.stringify({ conversationId, event: ui }),
			});
		});

		try {
			// Reason: runTask = let the agent work, then check the result against
			// what was asked and give it one chance to fix a mismatch. The check
			// is streamed as its own event so the feed can show it.
			await runTask(agent, chatModel, requireApiKey(), userMessage, augmentedMessage, (check) => {
				stream.writeSSE({
					event: "agent_event",
					data: JSON.stringify({
						conversationId,
						event: { type: "result_check", phase: check.phase, ...(check.check ?? {}) },
					}),
				});
			});

			// Get the assistant's final response
			const messages = agent.state.messages;
			const lastMessage = messages[messages.length - 1];

			await stream.writeSSE({
				event: "done",
				data: JSON.stringify({
					message: lastMessage,
					conversationId,
				}),
			});
		} catch (err) {
			await stream.writeSSE({
				event: "error",
				data: JSON.stringify({
					error: err instanceof Error ? err.message : String(err),
					stack: err instanceof Error ? err.stack : undefined,
				}),
			});
		} finally {
			unsubscribe();
			// Reason: an action can leave the foreground on loan (it keeps a
			// menu open). When the task ends — finished, failed or stopped —
			// the user's window goes back in front.
			await releaseForeground();
		}
	});
});

// ── Reset conversation ─────────────────────────────────────────
app.post("/reset", (c) => {
	resetAgent();
	return c.json({ success: true });
});

// ── Stop current generation ────────────────────────────────────
app.post("/stop", (c) => {
	stopAgent();
	return c.json({ success: true });
});

// ── Graceful shutdown ──────────────────────────────────────────
// Reason: Called by Rust (Tauri) before killing the process, so the
// embedding worker stops cleanly and the port is released. This is
// the primary fix for the "zombie on port 3040" issue — child.kill()
// alone doesn't reliably close the server on Windows.
app.post("/shutdown", (c) => {
	console.error("[pi-agent-service] Shutdown requested via HTTP.");
	// Respond first, then exit after a short delay
	setTimeout(() => {
		process.exit(0);
	}, 200);
	return c.json({ success: true });
});

/**
 * Start the HTTP server on the given port.
 * Writes the actual port to stdout as JSON so Rust can discover it.
 */
export function startServer(port: number): void {
	const server = serve(
		{ fetch: app.fetch, port },
		(info) => {
			const actualPort = typeof info.port === "number" ? info.port : port;

			// Reason: First line on stdout is the port announcement.
			// Rust reads exactly this line after spawning to know where to connect.
			// All other logging goes to stderr (console.error).
			process.stdout.write(JSON.stringify({ port: actualPort }) + "\n");

			console.error(`[pi-agent-service] HTTP server listening on http://127.0.0.1:${actualPort}`);
		},
	);

	// Graceful shutdown
	const shutdown = () => {
		console.error("[pi-agent-service] Shutting down...");
		server.close();
		process.exit(0);
	};

	process.on("SIGTERM", shutdown);
	process.on("SIGINT", shutdown);
}
