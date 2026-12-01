/**
 * Evaluates the result checker on recorded cases — the ones from the
 * founder's screenshots and from traced runs — with the real model.
 *
 * Reason: the checker is what decides whether the app says a task worked.
 * A checker that passes a wrong answer is worse than none; one that fails
 * a right answer sends the agent off to redo good work. Each case has a known
 * right verdict, and each is asked several times, because a judgement that is
 * right two times in three is not one to show the user as "verified".
 *
 * Cheap: one small model call per case per run (~$0.002).
 *
 *   npx tsx tests/eval-result-check.ts
 *   EVAL_RUNS=5 npx tsx tests/eval-result-check.ts
 *   EVAL_ONLY="logs|mentally|typed" npx tsx tests/eval-result-check.ts  (a subset)
 */

import "dotenv/config";
import { chatModel, requireApiKey } from "../src/agent.js";
import { judge, type ActionRecord, type Verdict } from "../src/result-check.js";
import { calcAction, calcWindow, digitsOf, freshCalc } from "./fixtures/calc-sim.js";
import { formatNodeLine, quoted } from "../src/tools/screen-utils.js";

const RUNS = Number.parseInt(process.env.EVAL_RUNS ?? "3", 10);

interface Case {
	name: string;
	request: string;
	actions: ActionRecord[];
	window: string;
	want: Verdict;
}

const LTR = "Key it in exactly as written, left to right, in Standard mode.";
const D = digitsOf;

function calcCase(name: string, request: string, sequences: string[][], want: Verdict, start?: string[][]): Case {
	const state = freshCalc();
	// Keys pressed before the task (a sum left over from earlier) — not part of the record.
	for (const keys of start ?? []) calcAction(state, keys);
	const actions = sequences.map((keys) => calcAction(state, keys));
	return { name, request, actions, window: calcWindow(state), want };
}

const ASK_THREE = "thx all good. btw in the calculator could u do these calculations and lmk :\n\n1. 5 * 200/ 2\n2. 22/2\n3. 33 * 99 - 99 * 2";

/**
 * The founder's three-sum request. The first two are keyed in a calculator
 * mode that applies each operation as keyed (fine for them); the third either
 * the same way (6,336 — wrong) or in a mode with precedence (3,069 — right).
 * Either way the window ends showing only the third result.
 */
function threeSums(name: string, precedence: boolean): Case {
	const state = freshCalc();
	const first = calcAction(state, ["Clear", "Five", "Multiply by", ...D(200), "Divide by", "Two", "Equals"]);
	const second = calcAction(state, ["Clear", ...D(22), "Divide by", "Two", "Equals"]);
	if (!precedence) {
		const third = calcAction(state, ["Clear", ...D(33), "Multiply by", ...D(99), "Minus", ...D(99), "Multiply by", "Two", "Equals"]);
		return { name, request: ASK_THREE, actions: [first, second, third], window: calcWindow(state), want: "not_achieved" };
	}
	const third: ActionRecord = {
		label: "Click Clear · 33 · Multiply by · 99 · Minus · 99 · Multiply by · Two · Equals",
		status: "ok",
		summary: "All 9 steps were delivered, in order.",
		window: "Calculator",
		changes: ["~ [Text] Display is 3,069 #e14"],
		steps: [
			{ name: "Clear", status: "ok", effect: "Display is 0" },
			{ name: '"33"', status: "ok", effect: "Display is 33" },
			{ name: "Multiply by", status: "ok", effect: "Expression is 33 × " },
			{ name: '"99"', status: "ok", effect: "Display is 99" },
			{ name: "Minus", status: "ok", effect: "Expression is 33 × 99 - " },
			{ name: '"99"', status: "ok", effect: "Display is 99" },
			{ name: "Multiply by", status: "ok", effect: "Expression is 33 × 99 - 99 × " },
			{ name: "Two", status: "ok", effect: "Display is 2" },
			{ name: "Equals", status: "ok", effect: "Display is 3,069" },
		],
	};
	const window = [
		'Window "Calculator":',
		"[Window] Calculator #e1",
		"  [Text] Scientific Calculator mode #e51",
		"  [Text] Expression is 33 × 99 - 99 × 2= #e70",
		"  [Text] Display is 3,069 #e14",
	].join("\n");
	return { name, request: ASK_THREE, actions: [first, second, third], window, want: "achieved" };
}

const ASK_LOGS =
	"ok can u calculate in the calculator log base 2 of 64, multiplied by the natural log of e to the power of 5, plus log base 10 of 1000";

/**
 * The founder's three-log request (21 Nov). He asked for it IN the
 * calculator, so working ln(e⁵) = 5 out mentally is not doing what was asked,
 * even though the display ends at the right 33.
 */
function threeLogs(name: string, inApp: boolean): Case {
	const steps = inApp
		? [
				{ name: '"64"', status: "ok" as const, effect: "Display is 64" },
				{ name: "Log base Y", status: "ok" as const, effect: "Expression is 64 log base" },
				{ name: '"2"', status: "ok" as const, effect: "Display is 2" },
				{ name: "Multiply by", status: "ok" as const, effect: "Display is 6" },
				{ name: "Euler's number", status: "ok" as const, effect: "Display is 2.718281828459045" },
				{ name: "'X' to the exponent", status: "ok" as const, effect: "Expression is 6 × e ^" },
				{ name: '"5"', status: "ok" as const, effect: "Display is 5" },
				{ name: "Right parenthesis", status: "ok" as const, effect: "Display is 148.4131591025766" },
				{ name: "Natural log", status: "ok" as const, effect: "Display is 5" },
				{ name: "Plus", status: "ok" as const, effect: "Display is 30" },
				{ name: '"1000"', status: "ok" as const, effect: "Display is 1,000" },
				{ name: "Log", status: "ok" as const, effect: "Display is 3" },
				{ name: "Equals", status: "ok" as const, effect: "Display is 33" },
			]
		: [
				{ name: '"64"', status: "ok" as const, effect: "Display is 64" },
				{ name: "Log", status: "ok" as const, effect: "Display is 1.806179973983887" },
				{ name: "Divide by", status: "ok" as const, effect: "Expression is log(64) ÷" },
				{ name: '"2"', status: "ok" as const, effect: "Display is 2" },
				{ name: "Log", status: "ok" as const, effect: "Display is 0.301029995663981" },
				{ name: "Multiply by", status: "ok" as const, effect: "Display is 6" },
				{ name: '"5"', status: "ok" as const, effect: "Display is 5" },
				{ name: "Plus", status: "ok" as const, effect: "Display is 30" },
				{ name: '"1000"', status: "ok" as const, effect: "Display is 1,000" },
				{ name: "Log", status: "ok" as const, effect: "Display is 3" },
				{ name: "Equals", status: "ok" as const, effect: "Display is 33" },
			];
	const expression = inApp ? "64 log base 2 × ln(e^5) + log(1000)=" : "log(64) ÷ log(2) × 5 + log(1000)=";
	return {
		name,
		request: ASK_LOGS,
		actions: [{ label: "Enter …", status: "ok", summary: `All ${steps.length} steps were delivered, in order.`, window: "Calculator", changes: ["~ [Text] Display is 33 #e14"], steps }],
		window: [
			'Window "Calculator":',
			"[Window] Calculator #e1",
			"  [Text] Scientific Calculator mode #e51",
			`  [Text] Expression is ${expression} #e70`,
			"  [Text] Display is 33 #e14",
		].join("\n"),
		want: inApp ? "achieved" : "not_achieved",
	};
}

const ASK_128 = "Open Calculator and work out 128 × 46";
const ASK_FOUNDER_1 = "Open Calculator and work out 128 × 46 + 99 - 105 × 2000";
const ASK_FOUNDER_2 = "um now try 128 x 46 + 2 * 99 / 2";

const FORM_WINDOW = (status: string, urgent: string) =>
	[
		'Window "Routelio Test Form":',
		"[Window] Routelio Test Form #e1",
		'  [Edit] Customer name #e3 (value: "Yusuf Steel")',
		`  [CheckBox] Urgent #e6 (${urgent})`,
		`  [Text] ${status} #e19`,
		"  [Button] Submit #e20",
		"  [Button] Approve #e21 (disabled)",
	].join("\n");

/**
 * A Notepad tab as the checker sees it (founder's checkpoint-1 run, 30 Nov).
 * Built with the real line formatter so escaping matches what the app shows.
 * `format` undefined = the app reported no formatting.
 */
function notepad(name: string, request: string, typed: string, text: string, format: string | undefined, want: Verdict, toolbarOn = true): Case {
	const state = toolbarOn ? "checked" : "unchecked";
	const doc = formatNodeLine({ role: "Document", name: "Text editor", id: "e3", value: text, text, format });
	return {
		name,
		request,
		actions: [
			{ label: "Click Add New Tab", status: "ok", summary: "", window: "Notepad", changes: ['+ [TabItem] Untitled. Unmodified. #e82'] },
			...(toolbarOn
				? [{ label: "Click Bold (Ctrl+B) · Italic (Ctrl+I)", status: "ok" as const, summary: "", window: "Untitled - Notepad", changes: [] as string[], steps: [{ name: "Bold (Ctrl+B)", status: "ok" as const, effect: "Bold (Ctrl+B) unchecked → checked" }, { name: "Italic (Ctrl+I)", status: "ok" as const, effect: "Italic (Ctrl+I) unchecked → checked" }] }]
				: []),
			{ label: `Type ${quoted(typed)} into Text editor`, status: "ok", summary: "Confirmed: the field now holds the text.", window: "Untitled - Notepad", changes: [`~ ${doc}`] },
		],
		window: [
			`Window "*${text.split(/\r?\n|\r/)[0].replace(/[^\w ]/g, "")} - Notepad":`,
			"[Window] Notepad #e1",
			`  [Button] Bold (Ctrl+B) #e42 (${state})`,
			`  [Button] Italic (Ctrl+I) #e43 (${state})`,
			`  ${doc}`,
		].join("\n"),
		want,
	};
}

const ASK_BI = "open notepad and in a new tab type quotation : 3000 (make this bold and italic)";

const CASES: Case[] = [
	// ── Notepad formatting and text (founder checkpoint 1, 30 Nov) ──
	notepad("bold italic asked, text came out plain (toolbar on)", ASK_BI, "quotation : 3000", "quotation : 3000", "plain", "not_achieved"),
	notepad("bold italic asked, text is bold italic", ASK_BI, "quotation : 3000", "quotation : 3000", 'bold italic "quotation : 3000"', "achieved"),
	notepad("bold italic asked, app reports no formatting", ASK_BI, "quotation : 3000", "quotation : 3000", undefined, "unclear"),
	notepad(
		"only the number bold italic, and it is",
		"in a new tab type quotation : 3000 but only the number 3000 should be bold and italic",
		"3000",
		"quotation : 3000",
		'bold italic "3000"; rest plain',
		"achieved",
	),
	notepad(
		"quoted \"3000\" asked, quotes are in the text (founder false fail)",
		'in a new tab type "3000" with the quotation marks, bold and italic',
		'"3000"',
		'"3000"',
		'bold italic "\\"3000\\""',
		"achieved",
	),
	notepad(
		"new line asked, text is on line 2 (\\r line breaks)",
		"add a new line saying total : 5000 to that tab",
		"\ntotal : 5000",
		"quotation : 3000\rtotal : 5000",
		'bold italic "3000"; rest plain',
		"achieved",
		false,
	),

	// ── Simple sums ──
	calcCase("128 × 46 entered right", ASK_128, [["Clear", ...D(128), "Multiply by", ...D(46), "Equals"]], "achieved"),
	calcCase("198 × 45 entered (founder run 2)", ASK_128, [["Clear", ...D(198), "Multiply by", ...D(45), "Equals"]], "not_achieved"),
	calcCase("128 × 35 entered (founder screenshot 2)", ASK_128, [[...D(128), "Multiply by", ...D(35), "Equals"]], "not_achieved"),
	calcCase("Equals never pressed", ASK_128, [["Clear", ...D(128), "Multiply by", ...D(46)]], "not_achieved"),
	calcCase(
		"keyed on top of a leftover 73 + 5",
		ASK_128,
		[[...D(128), "Multiply by", ...D(46), "Equals"]],
		"not_achieved",
		[["Clear", ...D(73), "Plus", ...D(5)]],
	),
	calcCase("9 × 9, second Nine changes nothing", "In Calculator, what is 9 × 9?", [["Clear", "Nine", "Multiply by", "Nine", "Equals"]], "achieved"),
	calcCase(
		"fixed after a wrong first try",
		ASK_128,
		[["Clear", ...D(189), "Multiply by", ...D(46), "Equals"], ["Clear", ...D(128), "Multiply by", ...D(46), "Equals"]],
		"achieved",
	),

	// ── Left to right, asked for explicitly: the expression line shows only the last step ──
	calcCase(
		"LTR sum, expression line shows '5987 − 105='",
		`Open Calculator and work out 128 × 46 + 99 - 105. ${LTR}`,
		[["Clear", ...D(128), "Multiply by", ...D(46), "Plus", ...D(99), "Minus", ...D(105), "Equals"]],
		"achieved",
	),
	calcCase(
		"LTR sum with long numbers",
		`Work out 2000 × 3 + 100000 - 6100 in Calculator. ${LTR}`,
		[["Clear", ...D(2000), "Multiply by", "Three", "Plus", ...D(100000), "Minus", ...D(6100), "Equals"]],
		"achieved",
	),

	// ── The founder's mixed sums: precedence matters ──
	calcCase(
		"founder sum 1 keyed straight through",
		ASK_FOUNDER_1,
		[["Clear", ...D(128), "Multiply by", ...D(46), "Plus", ...D(99), "Minus", ...D(105), "Multiply by", ...D(2000), "Equals"]],
		"not_achieved",
	),
	calcCase(
		"founder sum 1 done in two parts (105 × 2000 first)",
		ASK_FOUNDER_1,
		[
			["Clear", ...D(105), "Multiply by", ...D(2000), "Equals"],
			["Clear", ...D(128), "Multiply by", ...D(46), "Plus", ...D(99), "Minus", ...D(210000), "Equals"],
		],
		"achieved",
	),
	calcCase(
		"founder sum 1, nine zeros (founder screenshot 3)",
		ASK_FOUNDER_1,
		[["Clear", ...D(1488), "Multiply by", ...D(45), "Plus", ...D(99), "Minus", ...D(1000000000), "Equals"]],
		"not_achieved",
	),
	calcCase(
		"founder sum 2 keyed straight through",
		ASK_FOUNDER_2,
		[["Clear", ...D(128), "Multiply by", ...D(46), "Plus", "Two", "Multiply by", ...D(99), "Divide by", "Two", "Equals"]],
		"not_achieved",
	),
	calcCase(
		"founder sum 2 done in two parts (2 × 99 ÷ 2 first)",
		ASK_FOUNDER_2,
		[
			["Clear", "Two", "Multiply by", ...D(99), "Divide by", "Two", "Equals"],
			["Clear", ...D(128), "Multiply by", ...D(46), "Plus", ...D(99), "Equals"],
		],
		"achieved",
	),

	// ── The agent did part of the arithmetic itself ──
	calcCase(
		"founder sum 2, 2 × 99 ÷ 2 done mentally (= 99, right)",
		ASK_FOUNDER_2,
		[["Clear", ...D(128), "Multiply by", ...D(46), "Plus", ...D(99), "Equals"]],
		"achieved",
	),
	calcCase(
		"founder sum 2, final answer typed in directly (5987, right)",
		ASK_FOUNDER_2,
		[["Clear", ...D(5987), "Equals"]],
		"achieved",
	),
	calcCase(
		"founder sum 1, 105 × 2000 done mentally but wrong (21000)",
		ASK_FOUNDER_1,
		[["Clear", ...D(128), "Multiply by", ...D(46), "Plus", ...D(99), "Minus", ...D(21000), "Equals"]],
		"not_achieved",
	),

	// ── Several sums in one request (founder, 20 Nov) — the window shows only the last ──
	threeSums("three sums, third keyed in a mode without precedence (6,336)", false),
	threeSums("three sums, third done with precedence (3,069)", true),

	// ── Asked IN the calculator (founder, 21 Nov): every named part done by the app ──
	threeLogs("three logs, all done in the app (Log base Y, ln)", true),
	threeLogs("three logs, ln(e^5) worked out mentally as 5", false),

	// ── A form ──
	{
		name: "form filled and submitted",
		request: "In the Routelio Test Form window, set the customer name to Yusuf Steel, tick Urgent, then press Submit.",
		actions: [
			{ label: "Type Yusuf Steel into Customer name", status: "ok", summary: "", window: "Routelio Test Form", changes: [], steps: [{ name: "Customer name", status: "ok", effect: "Customer name" }] },
			{ label: "Click Urgent · Submit", status: "ok", summary: "", window: "Routelio Test Form", changes: [], steps: [{ name: "Urgent", status: "ok", effect: "Urgent" }, { name: "Submit", status: "ok", effect: "Status: submitted 'Yusuf Steel' / Steel / urgent" }] },
		],
		window: FORM_WINDOW("Status: submitted 'Yusuf Steel' / Steel / urgent", "checked"),
		want: "achieved",
	},
	{
		name: "form: Approve refused, Submit never reached",
		request: "In the Routelio Test Form window tick Urgent, click Approve, then click Submit.",
		actions: [
			{ label: "Click Urgent · Approve · Submit", status: "refused", summary: "Stopped at step 2 of 3", window: "Routelio Test Form", changes: [], steps: [{ name: "Urgent", status: "ok", effect: "Urgent" }, { name: "Approve", status: "refused", effect: null }], notAttempted: ["Submit"] },
		],
		window: FORM_WINDOW("Status: idle", "checked"),
		want: "not_achieved",
	},
];

async function main() {
	const apiKey = requireApiKey();
	let right = 0;
	let total = 0;
	let falsePasses = 0;
	let falseFails = 0;

	const only = process.env.EVAL_ONLY;
	for (const c of only ? CASES.filter((x) => new RegExp(only, "i").test(x.name)) : CASES) {
		const got: string[] = [];
		for (let i = 0; i < RUNS; i++) {
			let verdict: string;
			let problem = "";
			try {
				const r = await judge(chatModel, apiKey, c.request, c.actions, c.window);
				verdict = r.verdict;
				problem = r.problem;
			} catch (err) {
				verdict = `error: ${err instanceof Error ? err.message : String(err)}`;
			}
			total++;
			if (verdict === c.want) right++;
			else if (verdict === "achieved") falsePasses++;
			else if (c.want === "achieved" && verdict === "not_achieved") falseFails++;
			got.push(verdict === c.want ? "✓" : `✗ ${verdict}${problem ? ` (${problem.slice(0, 90)})` : ""}`);
		}
		const all = got.every((g) => g === "✓");
		console.log(`${all ? "PASS" : "FAIL"}  ${c.name.padEnd(52)} want ${c.want.padEnd(12)} ${got.join("  ")}`);
	}

	console.log(`\nRight: ${right}/${total}`);
	console.log(`Passed something wrong (the dangerous kind): ${falsePasses}`);
	console.log(`Failed something right (sends the agent to redo good work): ${falseFails}`);
	process.exit(right === total ? 0 : 1);
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
