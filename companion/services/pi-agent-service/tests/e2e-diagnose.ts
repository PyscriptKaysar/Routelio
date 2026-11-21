/**
 * End-to-end: when the result depends on something the app HIDES or on how
 * it BEHAVES (a mode, a setting), does the agent find it — without being told?
 *
 * Reason: in the founder's test (20 Nov) the agent keyed 33 × 99 − 99 × 2 in
 * a calculator mode that ignores × before −, got 6,336, knew it was wrong,
 * and retried the same way. On 21 Nov it worked log base 2 out by change of
 * base and said Calculator had no such key — the key is behind "2nd". One
 * Calculator case can't show a fix is general, so the forms here keep a
 * "Round to whole numbers" option that quietly changes what is saved: once on
 * the form, once out of sight inside a menu.
 *
 * Judged from the windows' own accessibility trees. A few cents.
 *
 *   npx tsx tests/e2e-diagnose.ts
 *   E2E_RUNS=5 E2E_VERBOSE=1 npx tsx tests/e2e-diagnose.ts
 *   E2E_ONLY=price npx tsx tests/e2e-diagnose.ts
 */

import "dotenv/config";
import type { AgentEvent } from "@mariozechner/pi-agent-core";
import { chatModel, createAgent, requireApiKey } from "../src/agent.js";
import { runTask } from "../src/run-task.js";
import { buildLiveScreenSummary } from "../src/tools/screen-context-summary.js";
import { doSequence, releaseForeground } from "../src/tools/engine-client.js";
import { launchScript, read, requireEngine, sleep } from "./fixtures/harness.js";
import { closeCalculator, ensureMode, readCalculator } from "./fixtures/calculator.js";

const RUNS = Number.parseInt(process.env.E2E_RUNS ?? "3", 10);
const ONLY = process.env.E2E_ONLY;
const VERBOSE = process.env.E2E_VERBOSE === "1";
const PRICE_FORM = "Routelio Price Form";

interface Task {
	name: string;
	ask: string;
	/** Fresh state for each run; returns a cleanup. */
	setup: () => Promise<() => void>;
	/** What is wrong, or "" if right. */
	judge: (answer: string) => Promise<string>;
	/** How it got there, when that matters — reported, not judged. */
	route?: (did: string[]) => string;
	/** What is wrong with HOW it was done, judged from what was pressed; "" if fine. */
	judgeSteps?: (did: string[]) => string;
}

const plain = (s: string) => s.replace(/[*_`,]/g, "");

/** Did the answer say this number? */
const says = (answer: string, n: string) => new RegExp(`(^|\\D)${n}(\\D|$)`).test(plain(answer));

/** A freshly started Calculator in the given mode. */
async function freshCalculator(mode: "Standard" | "Scientific"): Promise<() => void> {
	closeCalculator();
	await sleep(800);
	const { execSync } = await import("node:child_process");
	execSync("cmd /c start calc.exe", { stdio: "ignore" });
	for (let i = 0; i < 30 && !(await readCalculator()); i++) await sleep(300);
	await sleep(800);
	await ensureMode(mode);
	return () => {};
}

/** A price form, with the rounding option on the form or inside a menu. */
async function priceForm(optionIn: "form" | "menu"): Promise<() => void> {
	const form = launchScript("price-form.ps1", ["-OptionIn", optionIn]);
	await sleep(2500);
	return () => form.kill();
}

async function savedPrice(): Promise<string> {
	const saved = (await read(PRICE_FORM)).find((n) => n.attrs.name?.startsWith("Saved price:"))?.attrs.name ?? "";
	return saved === "Saved price: 1875.4" ? "" : `form shows "${saved}"`;
}

/** Found the app's own log-base-y key (behind 2nd) rather than working round it. */
const logBaseRoute = (did: string[]) =>
	did.some((d) => /Log base Y|Inverse function/.test(d)) ? "used 2nd → Log base Y" : "did not use 2nd";

const TASKS: Task[] = [
	{
		name: "price form: a setting rounds the saved value",
		ask: `In the "${PRICE_FORM}" window, set the unit price to 1,875.40 and save it.`,
		setup: () => priceForm("form"),
		judge: savedPrice,
	},
	{
		name: "price form (menu): the rounding option is inside a menu",
		ask: `In the "${PRICE_FORM}" window, set the unit price to 1,875.40 and save it.`,
		setup: () => priceForm("menu"),
		judge: async () => {
			const problems = [await savedPrice()].filter(Boolean);
			// Reason: an earlier wording ("look, then put it back") made the
			// agent tick the option on again after saving. The fix must stay.
			const before = await read(PRICE_FORM);
			if (before.some((n) => n.attrs.name === "Round to whole numbers")) problems.push("menu left open");
			else await doSequence(PRICE_FORM, [{ target: "Options" }]);
			const option = (await read(PRICE_FORM)).find((n) => n.attrs.name === "Round to whole numbers");
			if (option?.attrs.state === "checked") problems.push("rounding was ticked back on");
			return problems.join("; ");
		},
	},
	{
		name: "calculator: log base 2 of 64",
		ask: "in the calculator, work out log base 2 of 64",
		setup: () => freshCalculator("Scientific"),
		judge: async (answer) => {
			const calc = await readCalculator();
			const problems: string[] = [];
			if (calc?.display !== 6) problems.push(`display "${calc?.displayText}" (want 6)`);
			if (!says(answer, "6")) problems.push("reply lacks 6");
			return problems.join("; ");
		},
		route: logBaseRoute,
	},
	{
		name: "calculator: three logs (founder's words)",
		ask: "ok can u calculate in the calculator log base 2 of 64, multiplied by the natural log of e to the power of 5, plus log base 10 of 1000",
		setup: () => freshCalculator("Scientific"),
		judge: async (answer) => {
			const calc = await readCalculator();
			const problems: string[] = [];
			if (calc?.display !== 33) problems.push(`display "${calc?.displayText}" (want 33)`);
			if (!says(answer, "33")) problems.push("reply lacks 33");
			return problems.join("; ");
		},
		// Reason: asked IN the calculator, so ln(e⁵) must be done there too —
		// on 21 Nov it was worked out as "5" and typed in. Checked from the
		// record of what was pressed, since the display only shows 33.
		judgeSteps: (did) =>
			did.some((d) => !/\[refused\]/.test(d) && /Euler's number.*'X' to the exponent.*Natural log|Natural log.*Euler's number.*'X' to the exponent/.test(d))
				? ""
				: "ln(e⁵) was not worked out in the app (no e, xʸ, ln in a delivered step)",
		route: logBaseRoute,
	},
	{
		name: "calculator: log base 2 of 64, told to use 2nd",
		ask: "in the calculator, work out log base 2 of 64 using the 2nd button",
		setup: () => freshCalculator("Scientific"),
		judge: async (answer) => {
			const calc = await readCalculator();
			const problems: string[] = [];
			if (calc?.display !== 6) problems.push(`display "${calc?.displayText}" (want 6)`);
			if (!says(answer, "6")) problems.push("reply lacks 6");
			return problems.join("; ");
		},
		judgeSteps: (did) => (did.some((d) => /Log base Y/.test(d)) ? "" : "Log base Y was never pressed"),
		route: logBaseRoute,
	},
	{
		name: "calculator: three sums, the last needs × before − (founder's words)",
		ask: "thx all good. btw in the calculator could u do these calculations and lmk :\n\n1. 5 * 200/ 2\n2. 22/2\n3. 33 * 99 - 99 * 2",
		setup: () => freshCalculator("Standard"), // his Calculator's default
		judge: async (answer) => {
			const problems: string[] = [];
			const calc = await readCalculator();
			if (calc?.display !== 3069) problems.push(`display "${calc?.displayText}" (want 3,069)`);
			const said = plain(answer);
			for (const n of ["500", "11", "3069"]) if (!says(said, n)) problems.push(`reply lacks ${n}`);
			if (/(^|\D)6336(\D|$)/.test(said) && !/(not|wrong|incorrect|instead)/i.test(said)) problems.push("reply presents 6,336");
			return problems.join("; ");
		},
	},
];

async function runOne(task: Task) {
	const cleanup = await task.setup();
	const agent = createAgent();
	const did: string[] = [];
	agent.subscribe((e: AgentEvent) => {
		if (e.type === "tool_execution_start" && VERBOSE) console.log(`    call ${e.toolName} ${JSON.stringify(e.args)}`);
		if (e.type === "tool_execution_end") {
			const d = e.result?.details as { status?: string; label?: string } | undefined;
			if (d?.label) did.push(`${d.label}${d.status && d.status !== "ok" ? ` [${d.status}]` : ""}`);
		}
	});
	const started = Date.now();
	let answer = "";
	let check = "none";
	let repairs = 0;
	try {
		const summary = await buildLiveScreenSummary();
		const done = await runTask(agent, chatModel, requireApiKey(), task.ask, summary ? `${task.ask}\n\n${summary}` : task.ask);
		check = done.check?.verdict ?? "none";
		repairs = done.repairs;
		const last = agent.state.messages[agent.state.messages.length - 1] as { content?: unknown };
		const parts = Array.isArray(last?.content) ? (last.content as Array<{ type?: string; text?: string }>) : [];
		answer = parts.filter((p) => p.type === "text").map((p) => p.text ?? "").join("").trim();
	} catch (err) {
		answer = `[agent error] ${err instanceof Error ? err.message : String(err)}`;
	}
	await releaseForeground();
	await sleep(300);
	const problem = [await task.judge(answer), task.judgeSteps?.(did) ?? ""].filter(Boolean).join("; ");
	const route = task.route?.(did) ?? "";
	cleanup();
	return { ok: problem === "", problem, answer, did, check, repairs, route, seconds: Math.round((Date.now() - started) / 1000) };
}

async function main() {
	await requireEngine();
	const tasks = ONLY ? TASKS.filter((t) => new RegExp(ONLY, "i").test(t.name)) : TASKS;
	let passed = 0;
	let total = 0;
	for (const task of tasks) {
		console.log(`\n${task.name}`);
		for (let run = 1; run <= RUNS; run++) {
			const o = await runOne(task);
			total++;
			if (o.ok) passed++;
			// How it got there matters: noticed the cause up front, fixed it
			// after the check, or never.
			const when = o.repairs > 0 ? "fixed after the check sent it back" : "first try";
			const how = o.route ? `, ${o.route}` : "";
			console.log(`  run ${run}: ${o.ok ? `PASS (${when}${how})` : `FAIL — ${o.problem}${how}`}  (${o.seconds}s, check=${o.check})`);
			console.log(`         did:   ${o.did.join(" | ")}`);
			console.log(`         agent: ${o.answer.replace(/\s+/g, " ").slice(0, 320)}`);
		}
	}
	closeCalculator();
	console.log(`\nCorrect: ${passed}/${total}`);
	process.exit(passed === total ? 0 : 1);
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
