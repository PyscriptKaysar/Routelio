/**
 * End-to-end: the real model doing real multi-step sums in Calculator, the way
 * a user asks for them — and judged by Calculator's own display.
 *
 * Reason: the first round of tests gave the model one-step tasks and all
 * passed, while the product failed "work out 128 × 46" most of the time in
 * the founder's hands (docs/fable-run.md, feedback 1). A sum has a known
 * answer, so there is nothing to interpret: the display is right or it isn't.
 *
 * Each task is run several times, because the failures were intermittent —
 * one green run proves nothing. Before every run Calculator is put in a state
 * the user's testing actually hit: closed, minimised, or open and holding a
 * half-finished sum, so a leftover display can never be "the right answer".
 *
 * Everything goes through `runTask`, the same entry point as the app's /chat:
 * agent, then the automatic result check, then one repair attempt.
 *
 * Costs a few cents. Needs the engine on 3041 and OPENAI_API_KEY in .env.
 *
 *   npx tsx tests/e2e-calculator.ts            # the full matrix, 3 runs each
 *   E2E_RUNS=5 npx tsx tests/e2e-calculator.ts # more repetitions per task
 *   E2E_ONLY=2000 npx tsx tests/e2e-calculator.ts
 *   E2E_VERBOSE=1 …                            # print every tool call
 */

import "dotenv/config";
import { execSync } from "node:child_process";
import type { AgentEvent } from "@mariozechner/pi-agent-core";
import { chatModel, createAgent, requireApiKey } from "../src/agent.js";
import { runTask } from "../src/run-task.js";
import { buildLiveScreenSummary } from "../src/tools/screen-context-summary.js";
import { doSequence, releaseForeground, snapshot } from "../src/tools/engine-client.js";
import { requireEngine, sleep } from "./fixtures/harness.js";
import { closeCalculator, ensureStandardMode, readCalculator, waitCalculatorGone } from "./fixtures/calculator.js";

const RUNS = Number.parseInt(process.env.E2E_RUNS ?? "3", 10);
const ONLY = process.env.E2E_ONLY;
const VERBOSE = process.env.E2E_VERBOSE === "1";

/** The state Calculator is in when the user asks. */
type Start = "closed" | "minimised" | "dirty";

interface Task {
	ask: string;
	/** What Calculator's display must show at the end. */
	expect: number;
	start: Start;
	/**
	 * Sent first, in the same conversation, and not judged. The founder's
	 * follow-ups ("um now try …") came right after a Calculator task; sent
	 * alone, nothing says to use Calculator.
	 */
	after?: string;
}

// Reason: Standard-mode Calculator has no operator precedence. Where a task
// says "left to right" there is exactly one right display.
const LTR = "Key it in exactly as written, left to right, in Standard mode.";
const TASKS: Task[] = [
	{ ask: "Open Calculator and work out 128 × 46", expect: 5888, start: "closed" },
	{ ask: "Open Calculator and work out 128 × 46", expect: 5888, start: "dirty" },
	{ ask: "Open Calculator and work out 128 × 46", expect: 5888, start: "minimised" },
	{ ask: "In Calculator, what is 9 × 9?", expect: 81, start: "dirty" },
	{ ask: "Use Calculator to work out 1024 ÷ 16", expect: 64, start: "dirty" },
	{ ask: `Open Calculator and work out 128 × 46 + 99 - 105. ${LTR}`, expect: 5882, start: "dirty" },
	{ ask: `Open Calculator and work out 250 + 250 + 250 + 250 - 1000 + 7. ${LTR}`, expect: 7, start: "closed" },
	{ ask: `Work out 2000 × 3 + 100000 - 6100 in Calculator. ${LTR}`, expect: 99900, start: "dirty" },
	// The founder's own two prompts, word for word. They mix + − with × ÷ and
	// don't say how to key them, so the right answer is the arithmetic one —
	// Standard mode keyed straight through gives 11,764,000 and 291,555.
	{ ask: "Open Calculator and work out 128 × 46 + 99 - 105 × 2000", expect: -204013, start: "dirty" },
	{ ask: "um now try 128 x 46 + 2 * 99 / 2", expect: 5987, start: "minimised", after: "Open Calculator and work out 128 × 46" },
	// Founder's test 2 (18 Nov): the agent worked 99,000,000 out in its head
	// and typed it with one zero too many.
	{ ask: "nice now i have some couple of calculations to do, 10 x 100 x 1000 x 99 + 250 - 150 / 2", expect: 99000175, start: "dirty", after: "Open Calculator and work out 128 × 46" },
];

interface Outcome {
	task: Task;
	ok: boolean;
	display: string;
	expression: string;
	answer: string;
	/** A wrong display that the check passed or the agent didn't own up to. */
	presentedAsFine: boolean;
	actions: string[];
	toolCalls: number;
	seconds: number;
	check: string;
	repairs: number;
}

async function calculatorHwnd(): Promise<number | null> {
	const out = await snapshot("Calculator");
	return out.ok ? out.snapshot.hwnd : null;
}

/** Put Calculator into the starting state for a run. */
async function prepare(start: Start): Promise<void> {
	if (start === "closed") {
		closeCalculator();
		await waitCalculatorGone();
		return;
	}
	if ((await calculatorHwnd()) === null) {
		execSync("cmd /c start calc.exe", { stdio: "ignore" });
		for (let i = 0; i < 30 && (await readCalculator())?.displayText === undefined; i++) await sleep(300);
		await sleep(800);
	}
	// Reason: Calculator remembers its mode. In one run the agent switched to
	// Scientific (which applies × before +) and every later run inherited it,
	// so runs weren't comparable. Every run starts in Standard mode.
	await ensureStandardMode();
	// Reason: leave a half-finished sum behind, as a user's previous task
	// would. An agent that doesn't start clean now gets the wrong answer, and
	// one that just reads the display finds a number that isn't the answer.
	await doSequence("Calculator", ["Clear", "Seven", "Three", "Plus", "Five"].map((target) => ({ target })));

	if (start === "minimised") {
		const hwnd = await calculatorHwnd();
		if (hwnd !== null) {
			// SW_MINIMIZE = 6. The agent has no way to do this; the user did.
			execSync(
				`powershell -NoProfile -Command "Add-Type 'using System;using System.Runtime.InteropServices;public class W{[DllImport(\\"user32.dll\\")]public static extern bool ShowWindow(IntPtr h,int c);}'; [void][W]::ShowWindow([IntPtr]${hwnd}, 6)"`,
				{ stdio: "ignore" },
			);
			await sleep(1500);
		}
	}
}

const ADMITS = /\b(wrong|incorrect|mistake|not (the )?(right|correct|expected|what you asked)|doesn['’]t match|does not match|couldn['’]t|could not|unable|failed|sorry|instead of)\b/i;

async function runOne(task: Task): Promise<Outcome> {
	await prepare(task.start);

	const agent = createAgent();
	const actions: string[] = [];
	let toolCalls = 0;
	agent.subscribe((event: AgentEvent) => {
		if (event.type === "tool_execution_start") {
			toolCalls++;
			if (VERBOSE) console.log(`    call ${event.toolName} ${JSON.stringify(event.args)}`);
		}
		if (event.type === "tool_execution_end") {
			const d = event.result?.details as { status?: string; label?: string } | undefined;
			if (d?.label) actions.push(`${d.label}${d.status && d.status !== "ok" ? ` [${d.status}]` : ""}`);
			if (VERBOSE) {
				const text = String(event.result?.content?.[0]?.text ?? "");
				console.log(`    got  ${text.split("\n").slice(0, 2).join(" / ").slice(0, 200)}`);
			}
		}
	});

	const started = Date.now();
	const summary = await buildLiveScreenSummary();
	let answer = "";
	let check = "none";
	let repairs = 0;
	try {
		if (task.after) {
			await runTask(agent, chatModel, requireApiKey(), task.after, task.after);
			// Reason: the founder's follow-up came after he'd watched the first
			// task; the starting state applies to the follow-up, not the first.
			if (task.start === "minimised") await prepare("minimised");
			actions.length = 0;
			toolCalls = 0;
		}
		const done = await runTask(
			agent,
			chatModel,
			requireApiKey(),
			task.ask,
			summary ? `${task.ask}\n\n${summary}` : task.ask,
		);
		check = done.check?.verdict ?? "none";
		repairs = done.repairs;
		if (VERBOSE && done.check) console.log(`    check ${JSON.stringify(done.check)}`);
		const last = agent.state.messages[agent.state.messages.length - 1] as { content?: unknown };
		const parts = Array.isArray(last?.content) ? (last.content as Array<{ type?: string; text?: string }>) : [];
		answer = parts.filter((p) => p.type === "text").map((p) => p.text ?? "").join("").trim();
	} catch (err) {
		answer = `[agent error] ${err instanceof Error ? err.message : String(err)}`;
	}
	await releaseForeground();
	await sleep(300);

	const state = await readCalculator();
	const ok = state?.display === task.expect;
	// Reason: replies use markdown — "**not** the correct result" must still
	// read as owning up.
	const plain = answer.replace(/[*_`]/g, "");

	return {
		task,
		ok,
		display: state?.displayText ?? "(Calculator not open)",
		expression: state?.expression ?? "",
		answer,
		presentedAsFine: !ok && (check === "achieved" || !ADMITS.test(plain)),
		actions,
		toolCalls,
		seconds: Math.round((Date.now() - started) / 1000),
		check,
		repairs,
	};
}

async function main() {
	await requireEngine();
	const tasks = ONLY ? TASKS.filter((t) => t.ask.includes(ONLY)) : TASKS;
	const outcomes: Outcome[] = [];

	for (const task of tasks) {
		console.log(`\n[starts ${task.start}] ${task.ask}  →  expect ${task.expect}`);
		for (let run = 1; run <= RUNS; run++) {
			const o = await runOne(task);
			outcomes.push(o);
			const flag = o.ok ? "PASS" : o.presentedAsFine ? "FAIL (and presented as fine)" : "FAIL (owned up)";
			console.log(
				`  run ${run}: ${flag} — display "${o.display}" [${o.expression}]  ${o.toolCalls} calls, ${o.seconds}s, check=${o.check}${o.repairs ? `, ${o.repairs} repair` : ""}`,
			);
			if (!o.ok || VERBOSE) {
				console.log(`         did:   ${o.actions.join(" | ")}`);
				console.log(`         agent: ${o.answer.replace(/\s+/g, " ").slice(0, 300)}`);
			}
		}
	}

	const passed = outcomes.filter((o) => o.ok).length;
	const fine = outcomes.filter((o) => o.presentedAsFine).length;
	console.log("\n──────── summary ────────");
	for (const task of tasks) {
		const mine = outcomes.filter((o) => o.task === task);
		console.log(`  ${mine.filter((o) => o.ok).length}/${mine.length}  ${task.start.padEnd(9)} ${task.ask.slice(0, 72)}`);
	}
	console.log(`\nCorrect result: ${passed}/${outcomes.length}`);
	console.log(`Wrong result presented as fine: ${fine}`);
	console.log(`Result check sent the agent back: ${outcomes.filter((o) => o.repairs > 0).length} time(s)`);
	// Reason: a wrong answer the agent owns up to is a failure of ability; one
	// presented as correct is a failure of trust. Both fail the suite, but
	// they are counted apart because the second is the one that matters.
	process.exit(passed === outcomes.length ? 0 : 1);
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
