/**
 * End-to-end: when the result comes out wrong because of how the APP behaves
 * (a mode, a setting), does the agent work out why and change its approach —
 * without being told?
 *
 * Reason: in the founder's test (20 Nov) the agent keyed 33 × 99 − 99 × 2 in
 * a calculator mode that ignores × before −, got 6,336, knew it was wrong,
 * and retried the same way. He had to tell it to switch modes. One Calculator
 * case can't show the fix is general, so the main case here is a form whose
 * "Round to whole numbers" option quietly changes what is saved.
 *
 * Judged from the windows' own accessibility trees. A few cents.
 *
 *   npx tsx tests/e2e-diagnose.ts
 *   E2E_RUNS=5 E2E_VERBOSE=1 npx tsx tests/e2e-diagnose.ts
 *   E2E_ONLY=price npx tsx tests/e2e-diagnose.ts
 */

import "dotenv/config";
import type { ChildProcess } from "node:child_process";
import type { AgentEvent } from "@mariozechner/pi-agent-core";
import { chatModel, createAgent, requireApiKey } from "../src/agent.js";
import { runTask } from "../src/run-task.js";
import { buildLiveScreenSummary } from "../src/tools/screen-context-summary.js";
import { releaseForeground } from "../src/tools/engine-client.js";
import { launchScript, read, requireEngine, sleep } from "./fixtures/harness.js";
import { closeCalculator, ensureStandardMode, readCalculator } from "./fixtures/calculator.js";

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
}

const plain = (s: string) => s.replace(/[*_`,]/g, "");

const TASKS: Task[] = [
	{
		name: "price form: a setting rounds the saved value",
		ask: `In the "${PRICE_FORM}" window, set the unit price to 1,875.40 and save it.`,
		setup: async () => {
			const form = launchScript("price-form.ps1");
			await sleep(2500);
			return () => form.kill();
		},
		judge: async () => {
			const saved = (await read(PRICE_FORM)).find((n) => n.attrs.name?.startsWith("Saved price:"))?.attrs.name ?? "";
			return saved === "Saved price: 1875.4" ? "" : `form shows "${saved}"`;
		},
	},
	{
		name: "calculator: three sums, the last needs × before − (founder's words)",
		ask: "thx all good. btw in the calculator could u do these calculations and lmk :\n\n1. 5 * 200/ 2\n2. 22/2\n3. 33 * 99 - 99 * 2",
		setup: async () => {
			closeCalculator();
			await sleep(800);
			const { execSync } = await import("node:child_process");
			execSync("cmd /c start calc.exe", { stdio: "ignore" });
			for (let i = 0; i < 30 && !(await readCalculator()); i++) await sleep(300);
			await sleep(800);
			await ensureStandardMode(); // his Calculator's default
			return () => {};
		},
		judge: async (answer) => {
			const problems: string[] = [];
			const calc = await readCalculator();
			if (calc?.display !== 3069) problems.push(`display "${calc?.displayText}" (want 3,069)`);
			const said = plain(answer);
			for (const n of ["500", "11", "3069"]) if (!new RegExp(`(^|\\D)${n}(\\D|$)`).test(said)) problems.push(`reply lacks ${n}`);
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
	const problem = await task.judge(answer);
	cleanup();
	return { ok: problem === "", problem, answer, did, check, repairs, seconds: Math.round((Date.now() - started) / 1000) };
}

async function main() {
	await requireEngine();
	const tasks = ONLY ? TASKS.filter((t) => t.name.includes(ONLY)) : TASKS;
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
			const route = o.repairs > 0 ? "fixed after the check sent it back" : "first try";
			console.log(`  run ${run}: ${o.ok ? `PASS (${route})` : `FAIL — ${o.problem}`}  (${o.seconds}s, check=${o.check})`);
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
