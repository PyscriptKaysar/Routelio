/**
 * Turn the engine's verdict on an action into what the model reads, and into
 * the details the UI's action feed shows.
 *
 * Reason: the model can only be as honest as the text it's handed, so the
 * verdict goes first, in capitals, before anything else — a refusal can't be
 * skimmed past as a success. For a sequence, every step is listed with what
 * it did ("Two → Display is 12"), so a wrong key is visible in the result
 * instead of being buried under an "OK". Pure functions, unit-tested in
 * `tests/test-action-format.ts`.
 */

import type { AgentToolResult } from "@mariozechner/pi-agent-core";
import type { ActResult, ActStatus, SequenceResult } from "./engine-client.js";

const STATUS_LABEL: Record<ActStatus, string> = {
	ok: "OK",
	unconfirmed: "UNCONFIRMED",
	sent: "SENT (effect not verified)",
	no_change: "NO CHANGE",
	refused: "REFUSED — nothing was done",
	failed: "FAILED",
};

/** One step of a sequence, as the feed shows it. */
export interface StepDetail {
	/** The element as the model named it. */
	name: string;
	status: ActStatus;
	/** What it did, e.g. "Display is 12". */
	effect: string | null;
}

/** What the UI feed needs to draw one action. Kept small — no tree text. */
export interface ActionDetails {
	kind: "action";
	/** Short human label: `Click One · Two · Eight`, `Type into "File name"`. */
	label: string;
	status: ActStatus;
	summary: string;
	method: string | null;
	foreground: boolean;
	target: string | null;
	window: string | null;
	changes: string[];
	tookMs: number;
	/** Present for sequences: each step that ran. */
	steps?: StepDetail[];
	/** Names that were asked for but never attempted (it stopped before them). */
	notAttempted?: string[];
}

type Changes = ActResult["changes"];

/** Flatten a diff into `+ / - / ~` lines. */
export function changeLines(result: { changes: Changes }): string[] {
	const { added, removed, changed, omitted } = result.changes;
	const lines = [
		...changed.map((l) => `~ ${l}`),
		...added.map((l) => `+ ${l}`),
		...removed.map((l) => `- ${l}`),
	];
	if (omitted > 0) lines.push(`… and ${omitted} more changes not shown`);
	return lines;
}

/**
 * A reminder when an action leaves a menu open. Pure.
 *
 * Reason: when the agent opened a menu only to check a setting, it sometimes
 * left it open in the user's app. Said by the tool, where it happens, rather
 * than as one more rule in the prompt.
 */
export function openMenuNote(result: { changes: Changes }): string | null {
	const menus = result.changes.added.filter((l) => l.startsWith("[Menu]"));
	if (menus.length === 0) return null;
	const names = menus.map((l) => targetName(l)).join(", ");
	// Reason: Escape, not clicking the header again — in WinForms/Win32 apps a
	// second click on an open menu's header leaves it open (seen 21 Nov).
	return `A menu is open now (${names}). If you opened it only to look, close it with Escape (press_key) before you finish.`;
}

/** `[Button] Save #e12 (disabled)` → `Save`. Falls back to the role. */
export function targetName(target: string | null): string {
	if (!target) return "";
	const match = target.match(/^\[([^\]]+)\]\s*(.*?)\s*#e\d+/);
	if (!match) return target;
	const [, role, name] = match;
	return name || role;
}

/**
 * How a sequence step is named: the element acted on, or — for a value
 * entered on a keypad or keyboard — the value itself, in quotes.
 */
export function stepName(s: { target: string | null; requested: string }): string {
	if (s.target === "keypad" || s.target === "keyboard") return `"${s.requested}"`;
	return targetName(s.target) || s.requested;
}

function where(foreground: boolean): string {
	return foreground
		? "used the real keyboard/mouse; the window was brought forward"
		: "in the background; the user's mouse and focus were not touched";
}

/** The text handed to the model for a single action. */
export function formatActResult(what: string, result: ActResult): string {
	const delivered = result.status !== "refused" && result.status !== "failed";

	const lines: string[] = [`${what} → ${STATUS_LABEL[result.status]}`, result.summary];
	if (result.target) {
		lines.push(`Target: ${result.target}${result.window ? ` in "${result.window}"` : ""}`);
	}
	if (delivered && result.method) {
		lines.push(`How: ${result.method}, ${where(result.foreground)}`);
	}

	const changes = changeLines(result);
	if (changes.length > 0) {
		lines.push("What changed in the window (+ appeared, - gone, ~ changed):");
		for (const c of changes) lines.push(`  ${c}`);
	} else if (delivered) {
		lines.push("What changed in the window: nothing.");
	}
	const menu = openMenuNote(result);
	if (menu) lines.push(menu);
	return lines.join("\n");
}

/** Build the tool result for a single action: text for the model, details for the UI. */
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

/**
 * The text handed to the model for a sequence.
 *
 * Reason: each step shows the element that was ACTUALLY acted on and what it
 * did. With that list in front of it the model can see "Nine" where it meant
 * "Two" — the old per-call results said only "OK".
 */
export function formatSequence(what: string, asked: string[], result: SequenceResult): string {
	const lines: string[] = [`${what} → ${STATUS_LABEL[result.status]}`, result.summary];
	if (result.window) lines.push(`Window: ${result.window}`);

	if (result.steps.length > 0) {
		lines.push("Steps carried out, in order (element → what it did):");
		result.steps.forEach((s, i) => {
			const who = stepName(s);
			const did =
				s.status === "refused" || s.status === "failed"
					? `NOT DONE — ${s.summary}`
					: (s.effect ?? "(no visible change)");
			lines.push(`  ${i + 1}. ${who} → ${did}`);
		});
	}
	const skipped = asked.slice(result.steps.length);
	if (skipped.length > 0) {
		lines.push(`NOT attempted (it stopped before these): ${skipped.join(", ")}`);
	}
	if (result.steps.length > 0) {
		lines.push(`How: ${where(result.foreground)}`);
	}

	const changes = changeLines(result);
	if (changes.length > 0) {
		lines.push("The window now, compared with before the sequence (+ appeared, - gone, ~ changed):");
		for (const c of changes) lines.push(`  ${c}`);
	} else if (result.steps.length > 0) {
		lines.push("The window now: exactly as it was before the sequence.");
	}
	const menu = openMenuNote(result);
	if (menu) lines.push(menu);
	return lines.join("\n");
}

/** Build the tool result for a sequence. */
export function sequenceToolResult(
	what: string,
	label: string,
	asked: string[],
	result: SequenceResult,
): AgentToolResult<ActionDetails> {
	const skipped = asked.slice(result.steps.length);
	return {
		content: [{ type: "text" as const, text: formatSequence(what, asked, result) }],
		details: {
			kind: "action",
			label,
			status: result.status,
			summary: result.summary,
			method: result.steps.find((s) => s.method)?.method ?? null,
			foreground: result.foreground,
			target: result.steps.length === 1 ? result.steps[0].target : null,
			window: result.window,
			changes: changeLines(result),
			tookMs: result.tookMs,
			steps: result.steps.map((s) => ({
				name: stepName(s),
				status: s.status,
				effect: s.effect,
			})),
			...(skipped.length > 0 ? { notAttempted: skipped } : {}),
		},
	};
}
