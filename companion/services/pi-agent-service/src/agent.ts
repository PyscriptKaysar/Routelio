/**
 * Pi Agent instance configuration — model, tools, history pruning.
 *
 * The system prompt lives in `system-prompt.ts`; the action tools talk to the
 * engine's hands through `tools/engine-client.ts`.
 */

import { Agent, type AgentMessage } from "@mariozechner/pi-agent-core";
import type { Model } from "@mariozechner/pi-ai";
import { getScreenContext } from "./tools/screen.js";
import { listWindows } from "./tools/list-windows.js";
import { searchMemory } from "./tools/search-memory.js";
import { whatHappened } from "./tools/what-happened.js";
import { clickElement } from "./tools/click-element.js";
import { typeText } from "./tools/type-text.js";
import { pressKey } from "./tools/press-key.js";
import { openApplication } from "./tools/open-application.js";
import { SYSTEM_PROMPT } from "./system-prompt.js";
import { resetTurnGuard } from "./tools/turn-guard.js";
import { clearSources } from "./tools/provenance.js";

/**
 * How hard the agent thinks before each step. "low" by default; set
 * ROUTELIO_AGENT_THINKING=off to trade correctness for ~1-2s less per turn.
 */
const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high"] as const;
type AgentThinking = (typeof THINKING_LEVELS)[number];
const AGENT_THINKING: AgentThinking = (THINKING_LEVELS as readonly string[]).includes(process.env.ROUTELIO_AGENT_THINKING ?? "")
	? (process.env.ROUTELIO_AGENT_THINKING as AgentThinking)
	: "low";

// Reason: gpt-5.4-mini — a newer-generation "mini" that's much stronger than
// gpt-4o-mini at pulling a specific element out of a large, noisy UIA tree
// (gpt-4o-mini hallucinated on big windows like VS Code). Still cheap for
// testing: $0.75/M input, $4.50/M output, $0.075/M cached, 1.1M context.
// Custom Model object because pi-ai's getModel() doesn't expose it with our
// preferred settings.
export const chatModel: Model<"openai-responses"> = {
	id: "gpt-5.4-mini",
	name: "GPT-5.4 Mini",
	// Reason: the Responses API, not Chat Completions — OpenAI rejects tools
	// combined with reasoning on /v1/chat/completions for this model ("Function
	// tools with reasoning_effort are not supported"). Same model, same price.
	api: "openai-responses",
	provider: "openai",
	baseUrl: "https://api.openai.com/v1",
	// Reason: on, at a low level (see AGENT_THINKING above). Measured on the
	// founder's mixed sums: with reasoning off the model keyed "128 × 46 + 99
	// − 105 × 2000" straight through every time, even after being told
	// exactly what was wrong, or typed an answer it had worked out itself.
	reasoning: true,
	input: ["text"],
	cost: { input: 0.75, output: 4.5, cacheRead: 0.075, cacheWrite: 0 },
	contextWindow: 1_100_000,
	maxTokens: 16384,
};

// ── History pruning (context-window guard) ──────────────────────
// Reason: The agent keeps the full conversation forever, and screen-context
// tool results are huge (a VS Code UIA tree ≈ tens of thousands of tokens).
// The whole history is re-sent on every model call, so without a bound each
// question costs more and answers slower than the last. (On gpt-4o-mini, with
// a 128k window, a few questions made every later request 429 and lock up.)
// We trim OLD screen-context tool results (oldest first) once history passes a
// budget, keeping recent turns intact. Copies OpenClaw's context-pruning
// approach via pi-agent-core's transformContext hook.
const HISTORY_TOKEN_BUDGET = 60_000; // a cost/speed bound, far below the model's window
const PROTECT_RECENT_MESSAGES = 6; // ~3 user/assistant turns kept fully intact
const CLEARED_PLACEHOLDER =
	"[old screen context cleared to keep the conversation within the model's context window]";

// Reason: Cheap ~4-chars-per-token estimate over a message's text content.
function estimateMessageTokens(m: AgentMessage): number {
	const content = (m as { content?: unknown }).content;
	let chars = 0;
	if (typeof content === "string") {
		chars = content.length;
	} else if (Array.isArray(content)) {
		for (const part of content) {
			const p = part as { type?: string; text?: string };
			if (p?.type === "text" && typeof p.text === "string") chars += p.text.length;
			else chars += 512; // toolCall/image/other — flat estimate
		}
	}
	return Math.ceil(chars / 4);
}

// Reason: If total history exceeds the budget, replace the content of the
// OLDEST toolResult messages (the bulky screen dumps) with a placeholder until
// we're back under budget. Never deletes a message (keeps assistant→toolResult
// pairing valid) and never touches the last PROTECT_RECENT_MESSAGES.
function pruneHistory(messages: AgentMessage[]): AgentMessage[] {
	let running = messages.reduce((sum, m) => sum + estimateMessageTokens(m), 0);
	if (running <= HISTORY_TOKEN_BUDGET) return messages;

	const cutoff = Math.max(0, messages.length - PROTECT_RECENT_MESSAGES);
	return messages.map((m, i) => {
		if (running <= HISTORY_TOKEN_BUDGET) return m;
		if (i >= cutoff) return m; // protect the recent tail
		if ((m as { role?: string }).role !== "toolResult") return m;
		const before = estimateMessageTokens(m);
		const cleared = {
			...(m as object),
			content: [{ type: "text", text: CLEARED_PLACEHOLDER }],
		} as AgentMessage;
		running -= before - estimateMessageTokens(cleared);
		return cleared;
	});
}

/**
 * Create a new Pi Agent instance with Routelio tools.
 * Throws immediately if OPENAI_API_KEY is missing (fail-fast).
 */
export function createAgent(): Agent {
	// Reason: a new agent is a new conversation — see resetAgent.
	clearSources();
	const apiKey = requireApiKey();

	const agent = new Agent({
		initialState: {
			systemPrompt: SYSTEM_PROMPT,
			model: chatModel,
			thinkingLevel: AGENT_THINKING,
			tools: [listWindows, getScreenContext, whatHappened, searchMemory, openApplication, clickElement, typeText, pressKey],
		},
		// Reason: Provide the API key explicitly via callback.
		// Called on every LLM request.
		getApiKey: async () => apiKey,
		// Reason: Bound the context window before each LLM call — trims old
		// screen-context tool results once history grows large, so a long chat
		// can't 429 / lock up. See pruneHistory above.
		transformContext: async (messages) => pruneHistory(messages),
	});

	// Reason: see tools/turn-guard.ts — a refused action stops the rest of the
	// batch it was sent in, and a new turn starts with a clean slate.
	agent.subscribe((event) => {
		if (event.type === "turn_start") resetTurnGuard();
	});

	return agent;
}

/** The OpenAI key — for the agent, and for one-off calls outside it (the result check). */
export function requireApiKey(): string {
	const apiKey = process.env.OPENAI_API_KEY;
	if (!apiKey) {
		throw new Error(
			"OPENAI_API_KEY environment variable is required. " +
			"Add it to companion/services/pi-agent-service/.env",
		);
	}
	return apiKey;
}

let agentInstance: Agent | null = null;

export function getAgent(): Agent {
	if (!agentInstance) {
		agentInstance = createAgent();
	}
	return agentInstance;
}

/**
 * Initialize agent eagerly at startup (surfaces config errors immediately).
 * Called from index.ts before starting the HTTP server.
 */
export function initAgent(): Agent {
	agentInstance = createAgent();
	return agentInstance;
}

export function resetAgent() {
	if (agentInstance) {
		agentInstance.clearMessages();
	}
	// A new conversation: values seen in the old one are no longer sources.
	clearSources();
}

export function stopAgent() {
	if (agentInstance) {
		agentInstance.abort();
	}
}
