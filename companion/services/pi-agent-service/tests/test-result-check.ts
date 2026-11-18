/**
 * Unit checks for the pure parts of "did the task get done?":
 * reading the checker's reply, describing what was done, the repair prompts,
 * the sequence formatting the model reads, and the batch guard.
 *
 * Run: npx tsx tests/test-result-check.ts
 */

import { checkerInput, describeActions, parseVerdict, wasBlocked, wasDelivered, windowsToRead, type ActionRecord } from "../src/result-check.js";
import { ownUpPrompt, repairPrompt } from "../src/run-task.js";
import { formatSequence, sequenceToolResult } from "../src/tools/action-format.js";
import { batchStopped, noteAction, resetTurnGuard } from "../src/tools/turn-guard.js";
import type { SequenceResult } from "../src/tools/engine-client.js";

let failures = 0;
function check(name: string, ok: boolean, detail = "") {
	if (!ok) failures++;
	console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
	if (!ok && detail) console.log(`      ${detail}`);
}

// ── parseVerdict: only a clean "achieved" counts as achieved ────
{
	check("plain JSON", parseVerdict('{"verdict":"achieved","evidence":"Display is 5,888","problem":""}').verdict === "achieved");
	check("JSON inside prose and a code fence", parseVerdict('Here:\n```json\n{"verdict":"not_achieved","evidence":"x","problem":"entered 198"}\n```').verdict === "not_achieved");
	check("spelling variants of not achieved", parseVerdict('{"verdict":"Not Achieved"}').verdict === "not_achieved");
	check("garbage is unclear, never a pass", parseVerdict("Looks good to me!").verdict === "unclear");
	check("broken JSON is unclear", parseVerdict('{"verdict":"achieved",').verdict === "unclear");
	check("an unknown verdict word is unclear", parseVerdict('{"verdict":"mostly"}').verdict === "unclear");
	const p = parseVerdict('{"verdict":"not_achieved","evidence":"  Display is 8,910 ","problem":" entered 198 × 45 "}');
	check("evidence and problem are kept, trimmed", p.evidence === "Display is 8,910" && p.problem === "entered 198 × 45");
}

// ── What the checker is shown ────────────────────────────────────
const sum: ActionRecord = {
	label: "Click One · Nine · Eight",
	status: "ok",
	summary: "All 3 steps were delivered, in order.",
	window: "Calculator",
	changes: ['~ [Text] Display is 198 #e14: name "Display is 0" → "Display is 198"'],
	steps: [
		{ name: "One", status: "ok", effect: "Display is 1" },
		{ name: "Nine", status: "ok", effect: "Display is 19" },
		{ name: "Eight", status: "ok", effect: "Display is 198" },
	],
};
const refused: ActionRecord = {
	label: "Click Urgent · Approve · Submit",
	status: "refused",
	summary: "Stopped at step 2 of 3",
	window: "Routelio Test Form",
	changes: [],
	steps: [
		{ name: "Urgent", status: "ok", effect: "Urgent" },
		{ name: "Approve", status: "refused", effect: null },
	],
	notAttempted: ["Submit"],
};
{
	const text = describeActions([sum, refused]);
	check("each step shows the element and what it did", text.includes("Nine → Display is 19"), text);
	check("a refused step is marked NOT DONE", text.includes("Approve → NOT DONE"), text);
	check("skipped steps are listed", text.includes("NOT attempted: Submit"), text);
	check("the window is named", text.includes('in "Calculator"'), text);
	check("no actions is said plainly", describeActions([]) === "(no actions were carried out)");

	const input = checkerInput("work out 128 × 46", [sum], "Window \"Calculator\": [Text] Display is 198");
	const [asked, did, shows] = ["WHAT THE USER ASKED FOR:", "WHAT THE ASSISTANT ACTUALLY DID", "WHAT THE WINDOW SHOWS NOW:"].map((h) => input.indexOf(h));
	check("the request comes first, then the record, then the window", asked === 0 && asked < did && did < shows, input);
	// Reason: the checker judges the evidence; the agent's own claims must
	// never reach it. checkerInput takes no agent text at all — assert the
	// shape stays that way.
	check("the checker input has exactly three sections", (input.match(/^WHAT [^\n]*:$/gm) ?? []).length === 3, input);
}

// ── Was anything delivered? ──────────────────────────────────────
{
	check("an ok action was delivered", wasDelivered(sum));
	check("a sequence refused at step 2 still delivered step 1", wasDelivered(refused));
	check("a sequence refused at step 1 delivered nothing", !wasDelivered({ ...refused, steps: [{ name: "Approve", status: "refused", effect: null }] }));
	check("a failed single action delivered nothing", !wasDelivered({ ...sum, status: "failed", steps: undefined }));
	check("a refused step marks the action blocked", wasBlocked(refused));
	check("a clean sequence is not blocked", !wasBlocked(sum));
	check("a no-change step is not blocked", !wasBlocked({ ...sum, steps: [{ name: "Nine", status: "no_change", effect: null }] }));
}

// ── Which windows the checker reads ──────────────────────────────
{
	const formAct: ActionRecord = { ...sum, window: "Routelio Test Form" };
	check("acted-on windows first, then ones the agent read",
		JSON.stringify(windowsToRead([formAct], ["Routelio Invoice Source"])) === JSON.stringify(["Routelio Test Form", "Routelio Invoice Source"]));
	check("a window is not read twice (case-insensitive)",
		windowsToRead([formAct], ["routelio test form", "Routelio Invoice Source"]).length === 2);
	check("at most three windows", windowsToRead([formAct], ["A", "B", "C", "D"]).length === 3);
	check("a window where nothing was delivered still counts only if read",
		JSON.stringify(windowsToRead([{ ...refused, steps: [{ name: "Approve", status: "refused", effect: null }] }], [])) === "[]");
}

// ── The prompts sent back to the agent ───────────────────────────
{
	const r = repairPrompt({ verdict: "not_achieved", evidence: "Display is 8,910", problem: "entered 198 × 45, but 128 × 46 was asked" });
	check("repair: says it comes from Routelio, not the user", r.includes("not from the user"));
	check("repair: carries the problem and the evidence", r.includes("198 × 45") && r.includes("8,910"));
	check("repair: warns against redoing irreversible steps", /submitting|sending/.test(r));
	const o = ownUpPrompt({ verdict: "not_achieved", evidence: "Display is 8,910", problem: "wrong" });
	check("own up: forbids more actions", o.includes("Do not take any more actions"));
	check("own up: forbids offering the wrong value", o.includes("do not offer the wrong value"), o);
	check("no empty lines from missing fields", !repairPrompt({ verdict: "not_achieved", evidence: "", problem: "" }).includes("What is wrong:"));
}

// ── What the model reads after a sequence ────────────────────────
const stoppedSeq: SequenceResult = {
	status: "refused",
	summary: 'Stopped at step 2 of 3 ("Approve"): That element is disabled.',
	window: "Routelio Test Form",
	foreground: false,
	steps: [
		{ requested: "Urgent", target: "[CheckBox] Urgent #e6", status: "ok", summary: "", method: "toggle", foreground: false, effect: "Urgent" },
		{ requested: "Approve", target: "[Button] Approve #e21 (disabled)", status: "refused", summary: "That element is disabled.", method: null, foreground: false, effect: null },
	],
	requested: 3,
	changes: { added: [], removed: [], changed: ["[CheckBox] Urgent #e6: unchecked → checked"], omitted: 0 },
	tookMs: 900,
};
{
	const text = formatSequence('click in "Routelio Test Form"', ["Urgent", "Approve", "Submit"], stoppedSeq);
	check("sequence: verdict on the first line", text.startsWith('click in "Routelio Test Form" → REFUSED'), text);
	check("sequence: numbered steps with what they did", text.includes("1. Urgent → Urgent") && text.includes("2. Approve → NOT DONE"), text);
	check("sequence: the step it never reached is named", text.includes("NOT attempted (it stopped before these): Submit"), text);
	const tool = sequenceToolResult("x", "Click Urgent · Approve · Submit", ["Urgent", "Approve", "Submit"], stoppedSeq);
	check("sequence details carry per-step results for the feed", tool.details.steps?.length === 2 && tool.details.steps[1].status === "refused");
	check("sequence details carry the steps never attempted", tool.details.notAttempted?.[0] === "Submit");

	const nothing = formatSequence("x", ["Two"], { ...stoppedSeq, status: "no_change", steps: [{ ...stoppedSeq.steps[0], status: "no_change", effect: null }], changes: { added: [], removed: [], changed: [], omitted: 0 } });
	check("sequence: an unchanged window is said outright", nothing.includes("exactly as it was before the sequence"), nothing);
}

// ── Entered values are shown as values ──────────────────────────
{
	const entered: SequenceResult = {
		...stoppedSeq,
		status: "ok",
		steps: [
			{ requested: "Clear", target: "[Button] Clear #e26", status: "ok", summary: "", method: "invoke", foreground: false, effect: "Display is 0" },
			{ requested: "128", target: "keypad", status: "ok", summary: "", method: "keypad", foreground: false, effect: "Display is 128" },
		],
	};
	const text = formatSequence("x", ["Clear", '"128"'], entered);
	check("a keypad value reads as the value, not 'keypad'", text.includes('2. "128" → Display is 128'), text);
	const tool = sequenceToolResult("x", "Enter Clear · \"128\"", ["Clear", '"128"'], entered);
	check("…in the feed too", tool.details.steps?.[1].name === '"128"', JSON.stringify(tool.details.steps));
}

// ── The batch guard ─────────────────────────────────────────────
{
	resetTurnGuard();
	check("a fresh turn is not stopped", batchStopped() === null);
	noteAction("ok", "Click One");
	noteAction("no_change", "Click Nine");
	check("ok and no-change don't stop the batch", batchStopped() === null);
	noteAction("refused", "Click Approve");
	noteAction("failed", "Click Submit");
	const why = batchStopped();
	check("a refusal stops the rest of the batch, naming the first cause", why !== null && why.includes("Click Approve") && !why.includes("Click Submit"), String(why));
	resetTurnGuard();
	check("the next turn starts clean", batchStopped() === null);
}

console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
