/**
 * The result check — did the task the user asked for actually get done?
 *
 * Reason: the engine verifies each *step* ("this click changed the window").
 * That is not the same as the *task* being right, and treating it as if it
 * were is how the app showed seven green ticks and "128 × 46 = 4,480" while
 * Calculator read `128 × 35 =`. Every step had worked. The wrong buttons had
 * been pressed.
 *
 * So after the agent finishes acting, one more look is taken — a fresh read of
 * the window — and a separate model call is asked a narrow question: given
 * what was asked, what was actually entered, and what is on screen now, is
 * the OUTCOME the user asked for on screen? It works out the expected outcome
 * itself (with low reasoning — see judge()), compares it with the window, and
 * uses the record of what was entered to explain a mismatch. It never sees the
 * agent's own account of its work.
 *
 * The comparison is deliberately a second opinion on evidence, not the agent
 * marking its own homework: it sees the engine's record of which elements
 * were acted on, not the agent's account of it.
 */

import { completeSimple, type Api, type Model, type Usage } from "@mariozechner/pi-ai";
import { snapshot, type ActStatus } from "./tools/engine-client.js";
import { renderTree } from "./tools/screen-utils.js";
import type { ActionDetails } from "./tools/action-format.js";

export type Verdict = "achieved" | "not_achieved" | "unclear";

export interface ResultCheck {
	verdict: Verdict;
	/** What the window shows that settles it. */
	evidence: string;
	/** What is wrong, when not achieved. */
	problem: string;
}

/** One action as the engine recorded it (the tool's `details`). */
export type ActionRecord = Pick<
	ActionDetails,
	"label" | "status" | "summary" | "window" | "steps" | "notAttempted" | "changes"
>;

const DELIVERED: ReadonlySet<ActStatus> = new Set(["ok", "unconfirmed", "sent", "no_change"]);

/** Did this action touch the desktop at all? */
export function wasDelivered(action: ActionRecord): boolean {
	return DELIVERED.has(action.status) || (action.steps ?? []).some((s) => DELIVERED.has(s.status));
}

/** Did the engine refuse or fail any part of this action? */
export function wasBlocked(action: ActionRecord): boolean {
	const bad = (status: ActStatus) => status === "refused" || status === "failed";
	return bad(action.status) || (action.steps ?? []).some((s) => bad(s.status));
}

const VERDICT_WORD: Record<ActStatus, string> = {
	ok: "done",
	unconfirmed: "done, but not with the expected effect",
	sent: "keys sent",
	no_change: "delivered, nothing changed",
	refused: "REFUSED — not done",
	failed: "FAILED — not done",
};

/** The engine's record of what was done, as text for the checker. Pure. */
export function describeActions(actions: ActionRecord[]): string {
	if (actions.length === 0) return "(no actions were carried out)";
	const lines: string[] = [];
	actions.forEach((a, i) => {
		lines.push(`${i + 1}. ${a.label}${a.window ? ` — in "${a.window}"` : ""}: ${VERDICT_WORD[a.status]}`);
		if (a.steps && a.steps.length > 0) {
			for (const s of a.steps) {
				const did =
					s.status === "refused" || s.status === "failed"
						? "NOT DONE"
						: (s.effect ?? "(no visible change)");
				lines.push(`     ${s.name} → ${did}`);
			}
		} else if (a.status === "refused" || a.status === "failed") {
			lines.push(`     ${a.summary}`);
		} else {
			for (const c of a.changes.slice(0, 4)) lines.push(`     ${c}`);
		}
		if (a.notAttempted && a.notAttempted.length > 0) {
			lines.push(`     NOT attempted: ${a.notAttempted.join(", ")}`);
		}
	});
	return lines.join("\n");
}

/**
 * Read the checker's reply. Pure.
 *
 * Reason: anything that isn't a clean "achieved" must not count as one. A
 * reply that can't be parsed is "unclear" — never a pass.
 */
export function parseVerdict(reply: string): ResultCheck {
	const match = reply.match(/\{[\s\S]*\}/);
	if (match) {
		try {
			const o = JSON.parse(match[0]) as Record<string, unknown>;
			const v = String(o.verdict ?? "").toLowerCase().replace(/[\s-]+/g, "_");
			const verdict: Verdict = v === "achieved" ? "achieved" : v === "not_achieved" ? "not_achieved" : "unclear";
			return {
				verdict,
				evidence: typeof o.evidence === "string" ? o.evidence.trim() : "",
				problem: typeof o.problem === "string" ? o.problem.trim() : "",
			};
		} catch {
			// fall through
		}
	}
	return { verdict: "unclear", evidence: "", problem: "The result check did not return a readable answer." };
}

export const CHECKER_PROMPT = `You check the work of a desktop assistant. You are given:
1. what the user asked for,
2. the actions the assistant actually carried out, in order — the element each one acted on and what it changed,
3. what the window shows right now.

The question is whether the OUTCOME the user asked for is what the window shows now. The user cares about the result, not about which keys were pressed to get it.

How to judge:
1. Work out what outcome the request calls for.
   - For a calculation, work out the correct value yourself, carefully, step by step. A written expression means × and ÷ are done before + and − (so 33 × 99 − 99 × 2 is 3267 − 198 = 3069) — unless the user explicitly asked for it to be keyed in order / left to right, in which case apply each operation in the order written. A tool that applies each operation as it is keyed gives a different number; that number is wrong unless the user asked for that order.
   - For a form or a document, list each thing the user asked to be set, entered, ticked or pressed.
   - If the request has several parts that each produce their own result ("do these three sums and tell me"), work out the expected result of each part separately.
2. Compare that with what the window shows now. The window is the final word on the outcome — but a window only shows its latest state. When a request has several parts done one after another, an earlier part's result is shown in the record of actions (e.g. "Equals → Display is 500"); that counts as that part's result. Do not fail a request because the window no longer shows an earlier part — judge each part by the last result the record or the window shows for it.
3. Use the record of actions to confirm it and to explain any mismatch:
   - A step marked REFUSED, FAILED, NOT DONE or NOT attempted was not done.
   - If something the request needed was never done (a final Equals, Submit or Save), the outcome is not achieved.
   - A value can be left over from before the assistant started. If the window shows the right value but the actions could not have produced it (nothing that would make it was entered), it is not achieved.
   - If the request ITSELF says the work is to be done in an app ("in the calculator", "open Calculator and work out…", "use Excel to…"), the app must carry out each operation they named. Which window is open does not count as asking — only the words of the request. A number the assistant worked out itself and entered (typing 5 for ln(e⁵), or 6 × 5 + 3 for a whole sum) means that part was not done in the app: not achieved, even if the final number is right. Entering a result the app itself showed earlier in the record is fine.
   - If the user did not say where or how, shortcuts are fine: the assistant may work out part of it and type that part's result. Judge only whether the outcome is right.
   - If the user said HOW to do something (use a certain button, mode, menu or order), it must have been done that way.
   - Apps often show only the most recent step in a summary line (a calculator's expression line shows a running total and the last operation, e.g. "5987 − 105="). That alone is not a mismatch.
4. Use only this evidence. What the assistant said about its own work is not evidence.
   - Text a control holds is shown as an escaped string: in text: "\\"3000\\"" the quote marks are really in the text; \\n is a line break.
   - How text looks (bold, italic, underline, strikethrough) is shown only by a document's format note, e.g. format: bold "3000"; rest plain. Clicking Bold or Italic, or those buttons showing as on/checked, is NOT evidence of how the text looks — it only says what the next typing would look like.
   - Count only what the evidence shows. Formatting the user asked for is confirmed only by a format note on that text. With no format note at all, the formatting cannot be confirmed, so the verdict is "unclear" — never "achieved" — even if everything else is right.
5. If you cannot tell, the verdict is "unclear".

Reply with one JSON object and nothing else:
{"verdict":"achieved" | "not_achieved" | "unclear","evidence":"what settles it — quote the window or the actions","problem":"if not achieved: exactly what is wrong and what the right outcome is, e.g. \\"entered 198 × 45; 128 × 46 = 5,888 was asked for\\"; otherwise an empty string"}`;

// Reason: enough of the window to see a display, a status line or a form's
// fields; small enough that the check stays cheap.
const WINDOW_CHARS = 4_000;

// Reason: "medium", not "low" — at low the checker did its own arithmetic
// wrong 1 time in 105 (128 × 46 + 99 = "5,906"), and in the founder's run let
// 6,336 pass for 33 × 99 − 99 × 2. One call per task, so the cost is small.
export const CHECKER_THINKING = (process.env.ROUTELIO_CHECKER_THINKING ?? "medium") as "low" | "medium" | "high";
const MAX_WINDOWS = 3;

/** Read the windows that were acted on, as they are right now. */
async function windowsNow(actions: ActionRecord[], consulted: string[], signal?: AbortSignal): Promise<string> {
	const titles = windowsToRead(actions, consulted);
	const parts: string[] = [];
	for (const title of titles) {
		const out = await snapshot(title, signal);
		parts.push(
			out.ok
				? `Window "${out.snapshot.windowName}":\n${renderTree(out.snapshot.tree, WINDOW_CHARS)}`
				: `Window "${title}": could not be read (${out.error})`,
		);
	}
	return parts.length > 0 ? parts.join("\n\n") : "(no window could be read)";
}

/**
 * Which windows the checker reads: the ones acted on, most recent first, then
 * the ones the agent READ during the task. Pure; exported for tests.
 *
 * Reason: "make the form match the invoice" can only be judged by looking at
 * the invoice too. Reading only the windows that were acted on left the
 * checker blind to the source, and it answered "couldn't confirm" on a
 * correct fix every time.
 */
export function windowsToRead(actions: ActionRecord[], consulted: string[]): string[] {
	const titles: string[] = [];
	const add = (t: string | null | undefined) => {
		if (!t) return;
		const key = t.trim().toLowerCase();
		if (key && !titles.some((x) => x.trim().toLowerCase() === key)) titles.push(t);
	};
	for (const a of [...actions].reverse()) if (wasDelivered(a)) add(a.window);
	for (const t of [...consulted].reverse()) add(t);
	return titles.slice(0, MAX_WINDOWS);
}

/** Build the checker's input. Exported for tests. */
export function checkerInput(request: string, actions: ActionRecord[], windows: string): string {
	return [
		"WHAT THE USER ASKED FOR:",
		request.trim(),
		"",
		"WHAT THE ASSISTANT ACTUALLY DID (the engine's record):",
		describeActions(actions),
		"",
		"WHAT THE WINDOW SHOWS NOW:",
		windows,
	].join("\n");
}

/**
 * The judgement itself: request + record + window text → verdict.
 * Separate from reading the window so it can be evaluated on recorded cases
 * (tests/eval-result-check.ts). Throws on a model error.
 *
 * Reason for reasoning at all: measured on this model. Asked what a keyed
 * sequence evaluates to, it answered 177435795 with reasoning off and
 * 11764000 (correct) with it on. A checker that can't follow a key sequence
 * would just add noise. The level is CHECKER_THINKING (medium; see above).
 */
export async function judge(
	model: Model<Api>,
	apiKey: string,
	request: string,
	actions: ActionRecord[],
	windows: string,
	signal?: AbortSignal,
	/** Told what the call cost, even when it errored (it may still be billed). */
	onUsage?: (model: string, usage: Usage) => void,
): Promise<ResultCheck> {
	const reply = await completeSimple(
		{ ...model, reasoning: true },
		{
			systemPrompt: CHECKER_PROMPT,
			messages: [{ role: "user", content: checkerInput(request, actions, windows), timestamp: Date.now() }],
		},
		{ apiKey, maxTokens: 6_000, reasoning: CHECKER_THINKING, signal },
	);
	onUsage?.(reply.model, reply.usage);
	if (reply.stopReason === "error") throw new Error(reply.errorMessage ?? "the model call failed");
	const text = reply.content
		.filter((p): p is { type: "text"; text: string } => p.type === "text")
		.map((p) => p.text)
		.join("");
	return parseVerdict(text);
}

/** Read the window and ask whether the request was carried out. Never throws — a failed check is "unclear". */
export async function checkResult(
	model: Model<Api>,
	apiKey: string,
	request: string,
	actions: ActionRecord[],
	signal?: AbortSignal,
	/** Windows the agent read during the task (they may hold the source). */
	consulted: string[] = [],
	onUsage?: (model: string, usage: Usage) => void,
): Promise<ResultCheck> {
	try {
		const windows = await windowsNow(actions, consulted, signal);
		return await judge(model, apiKey, request, actions, windows, signal, onUsage);
	} catch (err) {
		if (signal?.aborted) throw err;
		const why = err instanceof Error ? err.message : String(err);
		return { verdict: "unclear", evidence: "", problem: `The result check could not run (${why}).` };
	}
}
