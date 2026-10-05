/**
 * Pi Agent instance configuration
 *
 * Reason: We use a custom Model object instead of getModel() because
 * "deepseek" is not a built-in provider in pi-ai's registry.
 * pi-ai's openai-completions provider auto-detects deepseek.com in the
 * baseUrl and disables supportsDeveloperRole (which would crash DeepSeek).
 * API key is provided via getApiKey callback since "deepseek" isn't in
 * pi-ai's env-api-keys map either.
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

// Reason: gpt-5.4-mini — a newer-generation "mini" that's much stronger than
// gpt-4o-mini at pulling a specific element out of a large, noisy UIA tree
// (gpt-4o-mini hallucinated on big windows like VS Code). Still cheap for
// testing: $0.75/M input, $4.50/M output, $0.075/M cached, 1.1M context.
// Custom Model object because pi-ai's getModel() doesn't expose it with our
// preferred settings; the openai-completions provider auto-handles OpenAI.
const chatModel: Model<"openai-completions"> = {
	id: "gpt-5.4-mini",
	name: "GPT-5.4 Mini",
	api: "openai-completions",
	provider: "openai",
	baseUrl: "https://api.openai.com/v1",
	reasoning: false,
	input: ["text"],
	cost: { input: 0.75, output: 4.5, cacheRead: 0.075, cacheWrite: 0 },
	contextWindow: 1_100_000,
	maxTokens: 16384,
};

// ── History pruning (context-window guard) ──────────────────────
// Reason: The agent keeps the full conversation forever, and screen-context
// tool results are huge (a VS Code UIA tree ≈ tens of thousands of tokens).
// Without this, a few questions balloon the history past gpt-4o-mini's 128k
// context / 200k TPM and every later request 429s + locks up. We trim OLD
// screen-context tool results (oldest first) once history passes a budget,
// keeping recent turns intact. Copies OpenClaw's context-pruning approach via
// pi-agent-core's transformContext hook.
const HISTORY_TOKEN_BUDGET = 60_000; // well under 128k window / 200k TPM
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
 * Throws immediately if DEEPSEEK_API_KEY is missing (fail-fast).
 */
export function createAgent(): Agent {
	const apiKey = process.env.OPENAI_API_KEY;
	if (!apiKey) {
		throw new Error(
			"OPENAI_API_KEY environment variable is required. " +
			"Add it to companion/services/pi-agent-service/.env",
		);
	}

	const agent = new Agent({
		initialState: {
			systemPrompt: `You are a screen-aware AI assistant that can see and interact with the user's desktop.

TOOLS:
- list_windows: See all open windows
- get_screen_context: Read UI elements/text from a window. For a question about a SPECIFIC app's content (e.g. "read my Notepad", "what's in VS Code"), ALWAYS pass windowFilter with that app/window name — this scopes to that window and returns its full content. Without windowFilter you get a size-limited overview of the focused window only.
  FRESHNESS: by default this returns the last STORED capture, which can be minutes old — the user must focus Routelio to talk to you, so the window they ask about is never the one being captured. Each response states how old the data is. Pass live: true (with windowFilter) to capture that window fresh RIGHT NOW. Use live: true when the question is about current state ("right now", "currently", "yet", "still") or when the window changes on its own — terminals, chats, inboxes, downloads, timers, media. Skip it for static content like a file open in an editor. Never state stale data as if it were current: either capture live, or say how old it is.
- what_happened: What the user was ACTUALLY DOING in a past time window — apps, documents, pages, in order, with durations. Use this for ANY question about the past ("what was I doing 30 mins ago", "what did I do today", "what sites did I look at"). Reads a recorded timeline; costs nothing.
- search_memory: Find something specific the user saw earlier by KEYWORD (an error, a phrase, a URL). Use what_happened for time questions, this for word questions.
- open_application: Open or activate an app (Calculator, Notepad, Chrome, etc.)
- click_element: Click a UI element by selector
- type_text: Type text into an input or the focused element
- press_key: Press a key or shortcut

WORKFLOW — Always follow this pattern:
1. LOOK first: Use get_screen_context to see what's on screen
2. ACT: Perform one action (click, type, press_key, open_application)
3. CONFIRM: Each action response includes "Current screen state" — read it to verify the action worked
4. If it didn't work, use get_screen_context again before retrying

SELECTOR FORMAT (for click_element, type_text, press_key):
- By name: "name:Save"
- By role: "role:Button"
- Combined: "name:File && role:MenuItem"
- OR: "role:Edit || role:Document"
Build selectors from the element names you see in get_screen_context output.

KEY FORMAT (for press_key):
- Single keys: "Enter", "Tab", "Escape", "Space", "Backspace", "Delete"
- Arrow keys: "Up", "Down", "Left", "Right"
- With modifiers: "Ctrl+S", "Ctrl+A", "Ctrl+C", "Ctrl+V", "Alt+F4", "Ctrl+Shift+S"
- Use "+" between modifiers and keys

OPENING APPS: Always use open_application — never try Win key + typing.

CRITICAL — windowName: ALWAYS pass windowName to click_element, type_text, and press_key. This ensures the action goes to the correct app window, not Routelio. Use the app name from list_windows or open_application.

SAFETY: Describe destructive actions before executing. Take one action at a time.`,
			model: chatModel,
			thinkingLevel: "off",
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

	return agent;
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
}

export function stopAgent() {
	if (agentInstance) {
		agentInstance.abort();
	}
}
