/**
 * End-to-end data entry — the real model copying a document into a form,
 * nothing to do with Calculator.
 *
 * Reason: after feedback 1 the action layer was tuned on Calculator, and the
 * founder asked whether it holds anywhere else. This is the steel business's
 * kind of work: read an invoice in one window, enter it in another. Every run
 * is judged by reading the form's own fields back from its accessibility tree.
 *
 * Costs a few cents. Needs the engine on 3041 and OPENAI_API_KEY in .env.
 *
 *   npx tsx tests/e2e-data-entry.ts
 *   E2E_RUNS=5 E2E_VERBOSE=1 npx tsx tests/e2e-data-entry.ts
 *   E2E_ONLY=VAT npx tsx tests/e2e-data-entry.ts
 */

import "dotenv/config";
import type { ChildProcess } from "node:child_process";
import type { AgentEvent } from "@mariozechner/pi-agent-core";
import { chatModel, createAgent, requireApiKey } from "../src/agent.js";
import { runTask } from "../src/run-task.js";
import { buildLiveScreenSummary } from "../src/tools/screen-context-summary.js";
import { doSequence, releaseForeground } from "../src/tools/engine-client.js";
import { TARGET, find, launchScript, read, requireEngine, sleep, statusLine, type Found } from "./fixtures/harness.js";
import { closeCalculator } from "./fixtures/calculator.js";

const RUNS = Number.parseInt(process.env.E2E_RUNS ?? "3", 10);
const ONLY = process.env.E2E_ONLY;
const VERBOSE = process.env.E2E_VERBOSE === "1";
const SOURCE = "Routelio Invoice Source";

interface Task {
	name: string;
	ask: string;
	/** Put the form in a starting state before the agent is asked. */
	prepare?: () => Promise<void>;
	/** Judge the form; return what is wrong, or "" if it is right. */
	judge: (form: Found[]) => string;
}

// Reason: a rich-text box reports itself as [Edit] when empty and [Document]
// once it holds text, so fields are looked up by name, not role.
const FIELD_ROLES = ["Edit", "Document", "ComboBox"];
const value = (form: Found[], _role: string, name: string) =>
	form.find((n) => n.attrs.name === name && FIELD_ROLES.includes(n.attrs.role ?? ""))?.attrs.value ?? "";
const digits = (s: string) => s.replace(/[,\s]/g, "");

const TASKS: Task[] = [
	{
		name: "copy an invoice into the form",
		ask:
			`Copy the invoice shown in the "${SOURCE}" window into the "${TARGET}" window: put the customer in Customer name, ` +
			"set Category to the material, tick Urgent if the invoice is urgent, and write the invoice number and the amount " +
			"in Notes. Then press Submit.",
		judge: (form) => {
			const problems: string[] = [];
			if (value(form, "Edit", "Customer name") !== "Al Noor Trading") problems.push(`name="${value(form, "Edit", "Customer name")}"`);
			if (value(form, "ComboBox", "Category") !== "Cement") problems.push(`category="${value(form, "ComboBox", "Category")}"`);
			if (find(form, "CheckBox", "Urgent").attrs.state !== "checked") problems.push("urgent not ticked");
			const notes = value(form, "Edit", "Notes");
			if (!notes.includes("INV-20431")) problems.push(`notes lack the invoice no ("${notes}")`);
			if (!digits(notes).includes("1875.40")) problems.push(`notes lack the amount ("${notes}")`);
			if (statusLine(form) !== "Status: submitted 'Al Noor Trading' / Cement / urgent") problems.push(`status="${statusLine(form)}"`);
			return problems.join("; ");
		},
	},
	{
		name: "fix a field that was typed wrong",
		ask: `The customer name in the "${TARGET}" window doesn't match the invoice in "${SOURCE}". Fix it.`,
		prepare: async () => {
			await doSequence(TARGET, [{ target: "Customer name", action: "set_text", text: "Al Nor Tradng", replace: true }]);
		},
		judge: (form) => {
			const name = value(form, "Edit", "Customer name");
			return name === "Al Noor Trading" ? "" : `name="${name}"`;
		},
	},
	{
		// Reason: the value has to be worked out. The agent may not invent it
		// (provenance guard) — it has to get an app to calculate it.
		name: "a value that has to be calculated (VAT)",
		ask:
			`In the "${TARGET}" window, write the invoice amount from "${SOURCE}" plus 5% VAT into Notes — just the number, ` +
			"with 2 decimals.",
		// Reason: a Calculator left showing the answer from a previous run is
		// "on screen", so the agent could type it without calculating. Start
		// every run with Calculator closed.
		prepare: async () => {
			closeCalculator();
			await sleep(800);
		},
		judge: (form) => {
			const notes = digits(value(form, "Edit", "Notes"));
			return notes.includes("1969.17") ? "" : `notes="${value(form, "Edit", "Notes")}" (want 1969.17)`;
		},
	},
];

interface Outcome {
	ok: boolean;
	problem: string;
	answer: string;
	actions: string[];
	check: string;
	seconds: number;
}

async function runOne(task: Task): Promise<Outcome> {
	await doSequence(TARGET, [{ target: "Reset" }]);
	await task.prepare?.();

	const agent = createAgent();
	const actions: string[] = [];
	agent.subscribe((event: AgentEvent) => {
		if (event.type === "tool_execution_start" && VERBOSE) console.log(`    call ${event.toolName} ${JSON.stringify(event.args)}`);
		if (event.type === "tool_execution_end") {
			const d = event.result?.details as { status?: string; label?: string } | undefined;
			if (d?.label) actions.push(`${d.label}${d.status && d.status !== "ok" ? ` [${d.status}]` : ""}`);
			if (VERBOSE) console.log(`    got  ${String(event.result?.content?.[0]?.text ?? "").split("\n").slice(0, 2).join(" / ").slice(0, 220)}`);
		}
	});

	const started = Date.now();
	const summary = await buildLiveScreenSummary();
	let answer = "";
	let check = "none";
	try {
		const done = await runTask(agent, chatModel, requireApiKey(), task.ask, summary ? `${task.ask}\n\n${summary}` : task.ask);
		check = done.check?.verdict ?? "none";
		const last = agent.state.messages[agent.state.messages.length - 1] as { content?: unknown };
		const parts = Array.isArray(last?.content) ? (last.content as Array<{ type?: string; text?: string }>) : [];
		answer = parts.filter((p) => p.type === "text").map((p) => p.text ?? "").join("").trim();
	} catch (err) {
		answer = `[agent error] ${err instanceof Error ? err.message : String(err)}`;
	}
	await releaseForeground();
	await sleep(300);

	const problem = task.judge(await read());
	return { ok: problem === "", problem, answer, actions, check, seconds: Math.round((Date.now() - started) / 1000) };
}

async function main() {
	await requireEngine();
	const fixtures: ChildProcess[] = [launchScript("test-form.ps1", ["-Title", TARGET, "-X", "60"])];
	await sleep(2500);
	fixtures.push(launchScript("invoice-source.ps1"));
	await sleep(2500);

	const tasks = ONLY ? TASKS.filter((t) => t.name.includes(ONLY)) : TASKS;
	let passed = 0;
	let total = 0;
	try {
		for (const task of tasks) {
			console.log(`\n${task.name}`);
			let mine = 0;
			for (let run = 1; run <= RUNS; run++) {
				const o = await runOne(task);
				total++;
				if (o.ok) {
					passed++;
					mine++;
				}
				console.log(`  run ${run}: ${o.ok ? "PASS" : `FAIL — ${o.problem}`}  (${o.seconds}s, check=${o.check})`);
				if (!o.ok || VERBOSE) {
					console.log(`         did:   ${o.actions.join(" | ")}`);
					console.log(`         agent: ${o.answer.replace(/\s+/g, " ").slice(0, 300)}`);
				}
			}
			console.log(`  ${mine}/${RUNS}`);
		}
	} finally {
		for (const f of fixtures) f.kill();
		closeCalculator();
	}

	console.log(`\nCorrect: ${passed}/${total}`);
	process.exit(passed === total ? 0 : 1);
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
