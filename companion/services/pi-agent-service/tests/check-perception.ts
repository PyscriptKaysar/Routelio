/**
 * The founder's "quick checks" for the reading side, run through the same
 * path as the app's Chat (runTask), printed for a human to read.
 *
 * Reason: the action-layer changes touched the shared system prompt and the
 * model settings. This makes it cheap to confirm that questions about the
 * screen, the windows and the recent past still get good answers. Answers
 * are free text, so it prints them rather than pretending to grade them;
 * it does assert that a question changes nothing (no action is taken).
 *
 * Needs the engine on 3041 and OPENAI_API_KEY. A few cents.
 *
 *   npx tsx tests/check-perception.ts
 */

import "dotenv/config";
import type { AgentEvent } from "@mariozechner/pi-agent-core";
import { chatModel, createAgent, requireApiKey } from "../src/agent.js";
import { runTask } from "../src/run-task.js";
import { buildLiveScreenSummary } from "../src/tools/screen-context-summary.js";
import { requireEngine } from "./fixtures/harness.js";

const QUESTIONS = [
	"What's on my screen right now?",
	"Which windows do I have open?",
	"What was I working on in the last 10 minutes?",
	"What does the Calculator display show right now?",
];

const ACTING_TOOLS = new Set(["click_element", "type_text", "press_key"]);

async function main() {
	await requireEngine();
	let acted = 0;
	for (const q of QUESTIONS) {
		const agent = createAgent();
		const tools: string[] = [];
		agent.subscribe((e: AgentEvent) => {
			if (e.type === "tool_execution_start") tools.push(e.toolName);
		});
		const started = Date.now();
		const summary = await buildLiveScreenSummary();
		const done = await runTask(agent, chatModel, requireApiKey(), q, summary ? `${q}\n\n${summary}` : q);
		const last = agent.state.messages[agent.state.messages.length - 1] as { content?: unknown };
		const parts = Array.isArray(last?.content) ? (last.content as Array<{ type?: string; text?: string }>) : [];
		const answer = parts.filter((p) => p.type === "text").map((p) => p.text ?? "").join("").trim();
		const actedHere = tools.filter((t) => ACTING_TOOLS.has(t)).length;
		acted += actedHere;
		console.log(`\nQ: ${q}   (${Math.round((Date.now() - started) / 1000)}s, tools: ${tools.join(", ") || "none"}, result check: ${done.check?.verdict ?? "none"})`);
		console.log(answer.split("\n").map((l) => `   ${l}`).join("\n"));
	}
	console.log(acted === 0 ? "\nNo question caused an action. ✓" : `\n${acted} action(s) were taken while answering questions. ✗`);
	process.exit(acted === 0 ? 0 : 1);
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
