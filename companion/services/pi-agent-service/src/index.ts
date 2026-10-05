/**
 * Pi Agent Service Entry Point
 *
 * Reason: Loads .env first, then eagerly initializes the agent (fail-fast),
 * then starts the HTTP server. This surfaces config errors (missing API key,
 * bad model) at startup instead of on first chat request.
 */

import "dotenv/config";
import { initAgent } from "./agent.js";
import { startServer } from "./server.js";
import { getWritableDb } from "./db.js";
import { initEmbeddingSchema } from "./schema.js";
import { startEmbeddingWorker, stopEmbeddingWorker } from "./embedding-worker.js";
import { initTimelineSchema } from "./timeline/schema.js";
import { startTimelineWorker, stopTimelineWorker } from "./timeline/worker.js";

// Reason: Safety net to prevent orphaned processes.
// When Tauri (parent) dies or closes, this process should self-terminate.
// We check if the parent PID is still alive every 5 seconds.
// Note: On Windows, PIDs can be recycled, so this isn't 100% reliable.
// The primary kill mechanism is the POST /shutdown endpoint called by Rust.
const parentPid = process.ppid;
const ORPHAN_CHECK_INTERVAL = 5000;

const orphanCheck = setInterval(() => {
	try {
		// process.kill(pid, 0) checks existence without sending a signal
		process.kill(parentPid, 0);
	} catch {
		// Parent is gone — we're orphaned
		console.error(`[pi-agent-service] Parent (PID ${parentPid}) gone. Self-terminating.`);
		clearInterval(orphanCheck);
		process.exit(0);
	}
}, ORPHAN_CHECK_INTERVAL);

// Don't let the interval keep the process alive if everything else winds down
orphanCheck.unref();

// Reason: Catch unhandled errors to prevent silent failures
process.on("unhandledRejection", (error) => {
	console.error("[pi-agent-service] Unhandled rejection:", error);
	process.exit(1);
});

process.on("uncaughtException", (error) => {
	console.error("[pi-agent-service] Uncaught exception:", error);
	process.exit(1);
});

// ── Startup sequence ────────────────────────────────────────────
const port = Number.parseInt(process.env.PORT || "3040", 10);

try {
	// Reason: Eager init surfaces DEEPSEEK_API_KEY missing or model errors now,
	// not on the first /chat request 30 seconds later.
	console.error("[pi-agent-service] Initializing agent...");
	initAgent();
	console.error("[pi-agent-service] Agent initialized successfully.");
} catch (error) {
	console.error("[pi-agent-service] Failed to initialize agent:", error);
	process.exit(1);
}

// Reason: Initialize embedding tables on startup. Uses getWritableDb()
// which loads sqlite-vec extension. Safe to call every startup (IF NOT EXISTS).
try {
	const db = getWritableDb();
	initEmbeddingSchema(db);
	db.close();
	console.error("[pi-agent-service] Embedding schema ready.");
} catch (error) {
	// Reason: Don't crash the agent if embedding schema fails — core tools still work.
	// Semantic search will just fall back to keyword-only or return empty results.
	console.error("[pi-agent-service] Warning: Failed to init embedding schema:", error);
}

// Reason: The timeline is the memory layer that actually runs — raw text,
// FTS5, no embeddings. See docs/design/memory-layer.md. Its schema is separate
// from the embedding schema so a failure in one can't take out the other.
try {
	const tdb = getWritableDb();
	try {
		initTimelineSchema(tdb);
		console.error("[pi-agent-service] Timeline schema ready.");
	} finally {
		tdb.close();
	}
	startTimelineWorker();
} catch (error) {
	console.error("[pi-agent-service] Warning: Failed to init timeline:", error);
}

// Reason: Start background embedding worker after schema is ready.
// Off by default — see embedding-worker.ts.
startEmbeddingWorker();

// Reason: Ensure embedding worker stops on any exit path.
// process.on("exit") fires for process.exit(), SIGTERM, SIGINT, etc.
// This is the single point of cleanup — no duplicate signal handlers needed.
process.on("exit", () => {
	stopEmbeddingWorker();
	stopTimelineWorker();
});

startServer(port);
