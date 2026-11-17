/**
 * Agent events, trimmed to what a UI needs to draw a live feed.
 *
 * Reason: raw `AgentEvent`s carry everything the model sees. A single
 * `tool_execution_end` for a screen read holds a 40 KB tree, every
 * `message_update` re-sends the whole message so far, and `agent_end` repeats
 * the entire conversation. Streaming that to the window per keystroke-sized
 * delta is megabytes for a task the UI shows as six lines. So the stream
 * carries the *shape* of the work — which step, what verdict, what changed —
 * and never the bulk.
 *
 * This only affects the `agent_event` SSE frames. The model's input and the
 * final `done` frame (which the Rust side reads) are untouched.
 */

import type { AgentEvent } from "@mariozechner/pi-agent-core";

const PREVIEW_CHARS = 600;

export type UiEvent =
	| { type: "agent_start" | "agent_end" | "turn_start" | "turn_end" }
	/** The assistant's text so far (replace, don't append). */
	| { type: "assistant_text"; text: string; final: boolean }
	| { type: "tool_start"; id: string; tool: string; args: Record<string, unknown> }
	| {
			type: "tool_end";
			id: string;
			tool: string;
			isError: boolean;
			/** The tool's own `details` — small by construction. */
			details: Record<string, unknown> | null;
			/** First lines of what the model was told, for the expandable row. */
			preview: string;
	  }
	/** The check of the finished task against what was asked — see run-task.ts. */
	| {
			type: "result_check";
			phase: "checking" | "retrying" | "final";
			verdict?: "achieved" | "not_achieved" | "unclear";
			evidence?: string;
			problem?: string;
	  };

function textOf(message: unknown): string {
	const content = (message as { content?: unknown })?.content;
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content
		.filter((p): p is { type: string; text: string } => p?.type === "text" && typeof p.text === "string")
		.map((p) => p.text)
		.join("");
}

function isAssistant(message: unknown): boolean {
	return (message as { role?: string })?.role === "assistant";
}

/** Map one agent event to its UI form, or null when the UI has no use for it. */
export function toUiEvent(event: AgentEvent): UiEvent | null {
	switch (event.type) {
		case "agent_start":
		case "agent_end":
		case "turn_start":
		case "turn_end":
			return { type: event.type };

		case "message_update":
		case "message_end": {
			// Reason: user and tool-result messages also flow through these
			// events; only the assistant's words belong in the transcript.
			if (!isAssistant(event.message)) return null;
			return { type: "assistant_text", text: textOf(event.message), final: event.type === "message_end" };
		}

		case "tool_execution_start":
			return { type: "tool_start", id: event.toolCallId, tool: event.toolName, args: event.args ?? {} };

		case "tool_execution_end": {
			const result = event.result as { content?: unknown; details?: Record<string, unknown> } | undefined;
			return {
				type: "tool_end",
				id: event.toolCallId,
				tool: event.toolName,
				isError: event.isError,
				details: result?.details ?? null,
				preview: textOf(result).slice(0, PREVIEW_CHARS),
			};
		}

		default:
			// message_start (nothing to show yet) and tool_execution_update.
			return null;
	}
}
