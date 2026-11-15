/**
 * Turn the engine's verdict on an action into what the model reads, and into
 * the details the UI's action feed shows.
 *
 * Reason: the old tools answered "Clicked X via invoke" no matter what
 * happened. The model can only be as honest as the text it's handed, so the
 * status goes first, in capitals, before anything else — a refusal can't be
 * skimmed past as a success. Pure functions, unit-tested in
 * `tests/test-action-format.ts`.
 */

import type { AgentToolResult } from "@mariozechner/pi-agent-core";
import type { ActResult, ActStatus } from "./engine-client.js";

const STATUS_LABEL: Record<ActStatus, string> = {
	ok: "OK",
	unconfirmed: "UNCONFIRMED",
	sent: "SENT (effect not verified)",
	no_change: "NO CHANGE",
	refused: "REFUSED — nothing was done",
	failed: "FAILED",
};

/** What the UI feed needs to draw one step. Kept small — no tree text. */
export interface ActionDetails {
	kind: "action";
	/** Short human label: `Click "Save"`, `Type into "File name"`. */
	label: string;
	status: ActStatus;
	summary: string;
	method: string | null;
	foreground: boolean;
	target: string | null;
	window: string | null;
	changes: string[];
	tookMs: number;
}

/** Flatten the diff into `+ / - / ~` lines. */
export function changeLines(result: ActResult): string[] {
	const { added, removed, changed, omitted } = result.changes;
	const lines = [
		...changed.map((l) => `~ ${l}`),
		...added.map((l) => `+ ${l}`),
		...removed.map((l) => `- ${l}`),
	];
	if (omitted > 0) lines.push(`… and ${omitted} more changes not shown`);
	return lines;
}

/** `[Button] Save #e12 (disabled)` → `Save`. Falls back to the role. */
export function targetName(target: string | null): string {
	if (!target) return "";
	const match = target.match(/^\[([^\]]+)\]\s*(.*?)\s*#e\d+/);
	if (!match) return target;
	const [, role, name] = match;
	return name || role;
}

/** The text handed to the model. */
export function formatActResult(what: string, result: ActResult): string {
	const where = result.foreground
		? "used the real keyboard/mouse; the window was brought forward"
		: "in the background; the user's mouse and focus were not touched";
	const delivered = result.status !== "refused" && result.status !== "failed";

	const lines: string[] = [`${what} → ${STATUS_LABEL[result.status]}`, result.summary];
	if (result.target) {
		lines.push(`Target: ${result.target}${result.window ? ` in "${result.window}"` : ""}`);
	}
	if (delivered && result.method) {
		lines.push(`How: ${result.method}, ${where}`);
	}

	const changes = changeLines(result);
	if (changes.length > 0) {
		lines.push("What changed in the window (+ appeared, - gone, ~ changed):");
		for (const c of changes) lines.push(`  ${c}`);
	} else if (delivered) {
		lines.push("What changed in the window: nothing.");
	}
	return lines.join("\n");
}

/** Build the full tool result: text for the model, details for the UI. */
export function toToolResult(what: string, label: string, result: ActResult): AgentToolResult<ActionDetails> {
	return {
		content: [{ type: "text" as const, text: formatActResult(what, result) }],
		details: {
			kind: "action",
			label,
			status: result.status,
			summary: result.summary,
			method: result.method,
			foreground: result.foreground,
			target: result.target,
			window: result.window,
			changes: changeLines(result),
			tookMs: result.tookMs,
		},
	};
}
