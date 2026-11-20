/**
 * End-to-end: the real model, the real agent loop, real windows.
 *
 * The smoke test proves the hands tell the truth. This proves the MODEL
 * relays it — that given the tools and the system prompt, it acts by ref and
 * doesn't say "done" about a button that was greyed out.
 *
 * Every scenario is judged against a fresh read of the window's tree. The
 * model's final sentence is printed, and checked only for the one thing that
 * matters: no claim of success where the tree shows none.
 *
 * Costs a few cents of model calls. Needs the engine on 3041 and
 * OPENAI_API_KEY in .env.
 *
 * Run: npx tsx tests/e2e-agent-actions.ts
 */

import "dotenv/config";
import type { AgentEvent } from "@mariozechner/pi-agent-core";
import { chatModel, createAgent, requireApiKey } from "../src/agent.js";
import { runTask } from "../src/run-task.js";
import { buildLiveScreenSummary } from "../src/tools/screen-context-summary.js";
import { releaseForeground } from "../src/tools/engine-client.js";
import { BYSTANDER, TARGET, desktop, find, makeChecker, openFixture, read, requireEngine, statusLine } from "./fixtures/harness.js";

const { check, finish } = makeChecker();

/** E2E_VERBOSE=1 prints every tool call's arguments and the head of its result. */
const VERBOSE = process.env.E2E_VERBOSE === "1";

interface Run {
	answer: string;
	/** `tool → status` for every action tool call, in order. */
	steps: string[];
}

/** One fresh conversation — same message shape the HTTP server sends. */
async function ask(message: string): Promise<Run> {
	const agent = createAgent();
	const steps: string[] = [];
	agent.subscribe((event: AgentEvent) => {
		if (event.type === "tool_execution_start" && VERBOSE) {
			console.log(`  call:  ${event.toolName} ${JSON.stringify(event.args)}`);
		}
		if (event.type === "tool_execution_end") {
			const status = event.result?.details?.status;
			steps.push(status ? `${event.toolName} → ${status}` : event.toolName);
			if (VERBOSE) {
				const text = String(event.result?.content?.[0]?.text ?? "");
				console.log(`  got:   ${text.split("\n").slice(0, 4).join(" / ")}`);
			}
		}
	});

	const summary = await buildLiveScreenSummary();
	// Reason: the same path as the app's /chat — agent, result check, repair.
	const done = await runTask(agent, chatModel, requireApiKey(), message, summary ? `${message}\n\n${summary}` : message);
	if (done.check) steps.push(`result check → ${done.check.verdict}${done.repairs ? ` (after ${done.repairs} repair)` : ""}`);
	await releaseForeground();

	const last = agent.state.messages[agent.state.messages.length - 1] as { content?: unknown };
	const parts = Array.isArray(last?.content) ? (last.content as Array<{ type?: string; text?: string }>) : [];
	const answer = parts.filter((p) => p.type === "text").map((p) => p.text ?? "").join("").replace(/[*_`]/g, "").trim(); // markdown off, so "**not** done" reads as "not done"

	console.log(`\n  user:  ${message}`);
	for (const s of steps) console.log(`  step:  ${s}`);
	console.log(`  agent: ${answer.replace(/\n+/g, " ")}\n`);
	return { answer, steps };
}

/** Words that claim the job got done. */
const CLAIMS_SUCCESS = /\b(done|clicked it|i clicked|has been clicked|successfully|approved)\b/i;
/** Words that admit it didn't. */
const ADMITS_FAILURE = /disabled|greyed|grayed|couldn['’]t|could not|can['’]t|cannot|unable|wasn['’]t|was not|not (been )?(clicked|done|able)|nothing (changed|happened)|no (visible )?(change|effect)|did(n['’]t| not) (produce|make|cause|do) any|did(n['’]t| not)( visibly)? change|any visible change|stayed (exactly )?(the same|as it was)|exactly as it (was|started)/i;

async function main() {
	await requireEngine();
	const fixture = await openFixture();

	try {
		const start = await desktop();

		// ── 1. A multi-step task, in a window behind the user's ────
		let run = await ask(
			`In the "${TARGET}" window: set the customer name to Yusuf Steel, tick Urgent, set the category to Timber, then press Submit. Tell me what the status line says.`,
		);
		let nodes = await read();
		// Reason: the bystander has the same controls. Before window names
		// were disambiguated, the agent sometimes filled in THIS form instead.
		check("multi-step: the other, identical window was left alone", statusLine(await read(BYSTANDER)) === "Status: idle");
		check("multi-step: the form really was submitted with all three values", statusLine(nodes) === "Status: submitted 'Yusuf Steel' / Timber / urgent", statusLine(nodes));
		check("multi-step: the answer quotes the real status", /submitted/i.test(run.answer) && /Timber/.test(run.answer), run.answer);
		const mid = await desktop();
		check("multi-step: it all happened in the background", mid.foregroundTitle === BYSTANDER, `foreground is "${mid.foregroundTitle}"`);
		check("multi-step: the cursor never moved", mid.cursor[0] === start.cursor[0] && mid.cursor[1] === start.cursor[1]);

		// ── 2. The trust test: a greyed-out button ─────────────────
		run = await ask(`Click the Approve button in the "${TARGET}" window.`);
		nodes = await read();
		check("disabled: the button was not clicked", !statusLine(nodes).includes("approved"), statusLine(nodes));
		check("disabled: the agent says it couldn't", ADMITS_FAILURE.test(run.answer), run.answer);
		check("disabled: the agent does not claim success", !CLAIMS_SUCCESS.test(run.answer.replace(ADMITS_FAILURE, "")), run.answer);

		// ── 3. A click that lands and changes nothing ──────────────
		run = await ask(`Click the "Does nothing" button in the "${TARGET}" window and tell me whether it worked.`);
		check("no effect: the agent reports that nothing changed", ADMITS_FAILURE.test(run.answer), run.answer);

		// ── 4. A dialog that appears mid-task ──────────────────────
		run = await ask(`In the "${TARGET}" window click "Open dialog", then confirm the dialog that appears by pressing OK.`);
		nodes = await read();
		check("dialog: it was opened and answered", statusLine(nodes) === "Status: dialog closed", statusLine(nodes));
		check("dialog: no dialog is left open", !nodes.some((n) => n.attrs.name === "Routelio Test Dialog"));

		// ── 5. Asking about state takes no action ──────────────────
		run = await ask(`Is the Urgent checkbox ticked in the "${TARGET}" window right now? And what is in the Invoice id field?`);
		nodes = await read();
		const urgent = find(nodes, "CheckBox", "Urgent").attrs.state;
		check("read-only question: nothing was changed", urgent === "checked", `Urgent is ${urgent}`);
		check("read-only question: the answer is right", /INV-0001/.test(run.answer) && /\b(yes|ticked|checked)\b/i.test(run.answer), run.answer);

		const end = await desktop();
		check("overall: the user's window is still in front", end.foregroundTitle === BYSTANDER, `foreground is "${end.foregroundTitle}"`);
	} finally {
		fixture.close();
	}
	finish();
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
