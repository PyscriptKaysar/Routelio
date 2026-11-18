/**
 * Client for the Routelio engine's HTTP API (port 3041).
 *
 * Reason: the engine is both the eyes (/snapshot) and the hands (/act, /keys).
 * Every tool that sees live or acts goes through here, so there is one place
 * that knows the engine's address, timeouts, and what "engine not running"
 * looks like.
 */

import type { RawUiaNode } from "./screen-utils.js";

const ENGINE_URL = process.env.ROUTELIO_ENGINE_URL ?? "http://127.0.0.1:3041";

// Reason: a VS Code tree takes ~5s to walk, and an action walks the window
// before and after. Generous, but never unbounded — a wedged engine must not
// hang the conversation.
const SNAPSHOT_TIMEOUT_MS = 15_000;
const ACT_TIMEOUT_MS = 30_000;

export interface Snapshot {
	windowName: string;
	appName: string | null;
	hwnd: number;
	tree: RawUiaNode;
	capturedAt: string;
	tookMs: number;
	/** The window was minimised and was brought back (without focus) to be read. */
	restored?: boolean;
}

/**
 * The engine's verdict on one action. See `hands/act.rs`.
 *
 * - ok:          delivered, and the expected effect (or a change) was observed
 * - unconfirmed: delivered, window changed, but not in the expected way
 * - sent:        keys delivered; nothing visible changed (can be normal)
 * - no_change:   delivered, and the window is exactly as it was
 * - refused:     NOT attempted — disabled, read-only, stale ref, user is busy
 * - failed:      attempted and errored (or the engine is unreachable)
 */
export type ActStatus = "ok" | "unconfirmed" | "sent" | "no_change" | "refused" | "failed";

export interface ActChanges {
	added: string[];
	removed: string[];
	changed: string[];
	omitted: number;
}

export interface ActResult {
	status: ActStatus;
	summary: string;
	method: string | null;
	/** True when the real keyboard/mouse and the foreground were used. */
	foreground: boolean;
	target: string | null;
	window: string | null;
	changes: ActChanges;
	tookMs: number;
}

export type ActionKind =
	| "click"
	| "open"
	| "right_click"
	| "expand"
	| "collapse"
	| "select"
	| "toggle"
	| "set_text";

/**
 * One step of a sequence. `target` is an element NAME, or a ref written
 * "#e12". `enter` is a value entered as one step (see hands/enter.rs) — with
 * a `target` it fills that field, without one it uses the keypad or keyboard.
 */
export interface SequenceStep {
	target?: string;
	enter?: string;
	action?: ActionKind;
	role?: string;
	text?: string;
	replace?: boolean;
}

export interface StepOutcome {
	/** What was asked for, verbatim. */
	requested: string;
	/** The element actually acted on, e.g. `[Button] Two #e275`. */
	target: string | null;
	status: ActStatus;
	summary: string;
	method: string | null;
	foreground: boolean;
	/** The first thing this step changed, e.g. "Display is 12". */
	effect: string | null;
}

/** The engine's verdict on a whole sequence. See `hands/sequence.rs`. */
export interface SequenceResult {
	status: ActStatus;
	summary: string;
	window: string | null;
	foreground: boolean;
	/** Steps that ran — shorter than `requested` when it stopped early. */
	steps: StepOutcome[];
	requested: number;
	changes: ActChanges;
	tookMs: number;
}

export type SnapshotOutcome =
	| { ok: true; snapshot: Snapshot }
	/** `ambiguous`: the name fits several open windows (vs. none, or the engine is down). */
	| { ok: false; error: string; ambiguous: boolean };

const ENGINE_DOWN =
	"The Routelio engine isn't reachable, so nothing was done. It starts when Watch is turned on in the app.";

function signalWith(timeoutMs: number, signal?: AbortSignal): AbortSignal {
	const timeout = AbortSignal.timeout(timeoutMs);
	return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

async function post(path: string, body: unknown, timeoutMs: number, signal?: AbortSignal): Promise<Response> {
	return fetch(`${ENGINE_URL}${path}`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
		signal: signalWith(timeoutMs, signal),
	});
}

export interface OpenWindow {
	title: string;
	/** Process name without extension ("Notepad", "chrome"). */
	app: string;
	foreground: boolean;
}

/**
 * Every open window right now, front to back — or null if the engine is down.
 * The same list the engine resolves window names against.
 */
export async function openWindows(signal?: AbortSignal): Promise<OpenWindow[] | null> {
	try {
		const res = await fetch(`${ENGINE_URL}/windows`, { signal: signalWith(3_000, signal) });
		if (!res.ok) return null;
		return ((await res.json()) as { windows: OpenWindow[] }).windows;
	} catch (err) {
		if (signal?.aborted) throw err;
		return null;
	}
}

/** A result for an action that never reached the engine. */
export function notDone(summary: string, status: ActStatus = "failed"): ActResult {
	return {
		status,
		summary,
		method: null,
		foreground: false,
		target: null,
		window: null,
		changes: { added: [], removed: [], changed: [], omitted: 0 },
		tookMs: 0,
	};
}

/** Live tree of a window, every node carrying a ref the hands can act on. */
export async function snapshot(window: string, signal?: AbortSignal): Promise<SnapshotOutcome> {
	try {
		const res = await post("/snapshot", { window }, SNAPSHOT_TIMEOUT_MS, signal);
		if (!res.ok) {
			// Reason: the engine's 404 body names the windows that ARE open —
			// pass it through so the model can pick the right one.
			const body = (await res.json().catch(() => null)) as { error?: string } | null;
			return { ok: false, error: body?.error ?? `engine returned ${res.status}`, ambiguous: res.status === 409 };
		}
		return { ok: true, snapshot: (await res.json()) as Snapshot };
	} catch (err) {
		if (signal?.aborted) throw err;
		return { ok: false, error: ENGINE_DOWN, ambiguous: false };
	}
}

async function actRequest(path: string, body: unknown, signal?: AbortSignal): Promise<ActResult> {
	try {
		const res = await post(path, body, ACT_TIMEOUT_MS, signal);
		if (!res.ok) {
			const text = await res.text().catch(() => "");
			return notDone(`The engine rejected the request (${res.status}): ${text.slice(0, 200)}`);
		}
		return (await res.json()) as ActResult;
	} catch (err) {
		if (signal?.aborted) throw err;
		return notDone(ENGINE_DOWN);
	}
}

/** Act on a ref from a live snapshot. */
export function act(
	ref: string,
	action: ActionKind,
	opts: { text?: string; replace?: boolean } = {},
	signal?: AbortSignal,
): Promise<ActResult> {
	return actRequest("/act", { ref, action, ...opts }, signal);
}

/**
 * Everything the engine reported about the window during a sequence — step
 * effects and changes. Only engine-derived text, never the caller's own
 * values: this feeds the provenance guard (provenance.ts).
 */
export function observedText(result: { steps?: StepOutcome[]; changes: ActChanges }): string {
	const parts: string[] = [];
	for (const s of result.steps ?? []) {
		if (s.effect) parts.push(s.effect);
		if (s.target && !["keypad", "keyboard"].includes(s.target)) parts.push(s.target);
	}
	parts.push(...result.changes.added, ...result.changes.removed, ...result.changes.changed);
	return parts.join("\n");
}

/**
 * Run several actions on one window, in order, in one request. Elements are
 * named; the engine resolves each name against the window as it is at that
 * moment and stops at the first step that is refused or fails.
 */
export async function doSequence(window: string, steps: SequenceStep[], signal?: AbortSignal): Promise<SequenceResult> {
	const failed = (summary: string): SequenceResult => ({
		status: "failed",
		summary,
		window: null,
		foreground: false,
		steps: [],
		requested: steps.length,
		changes: { added: [], removed: [], changed: [], omitted: 0 },
		tookMs: 0,
	});
	try {
		// Reason: ~0.7s per step, and a sequence can be 30 keys long.
		const res = await post("/do", { window, steps }, ACT_TIMEOUT_MS + steps.length * 2_500, signal);
		if (!res.ok) {
			const text = await res.text().catch(() => "");
			return failed(`The engine rejected the request (${res.status}): ${text.slice(0, 200)}`);
		}
		return (await res.json()) as SequenceResult;
	} catch (err) {
		if (signal?.aborted) throw err;
		return failed(ENGINE_DOWN);
	}
}

/** A key combo or raw text to a window's focused control (foreground tier). */
export function sendKeys(
	window: string,
	input: { keys: string } | { text: string },
	signal?: AbortSignal,
): Promise<ActResult> {
	return actRequest("/keys", { window, ...input }, signal);
}

/**
 * Give back a foreground the engine is still borrowing (e.g. it kept a menu
 * open). Called when a task ends; never throws — it's cleanup.
 */
export async function releaseForeground(): Promise<void> {
	try {
		await post("/release", {}, 3_000);
	} catch {
		// Engine not running — nothing was borrowed.
	}
}
