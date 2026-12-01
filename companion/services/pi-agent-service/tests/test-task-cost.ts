/**
 * Unit checks for per-task cost logging: the meter's arithmetic, the log line,
 * the JSONL writer, and that runTask bills agent replies and still logs a task
 * that errored. Uses a fake agent: no API key, no engine.
 *
 * Run: npx tsx tests/test-task-cost.ts
 */

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Agent, AgentEvent } from "@mariozechner/pi-agent-core";
import type { Api, Model, Usage } from "@mariozechner/pi-ai";
import { clipRequest, formatCostLine, recordTaskCost, TaskCostMeter, type CostRecord } from "../src/task-cost.js";

let failures = 0;
function check(name: string, ok: boolean, detail = "") {
	if (!ok) failures++;
	console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
	if (!ok && detail) console.log(`      ${detail}`);
}

function usage(input: number, output: number, cacheRead: number, usd: number): Usage {
	return {
		input,
		output,
		cacheRead,
		cacheWrite: 0,
		totalTokens: input + output + cacheRead,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: usd },
	};
}

const near = (a: number, b: number) => Math.abs(a - b) < 1e-9;

const dir = mkdtempSync(join(tmpdir(), "routelio-cost-"));
// Reason: runTask writes to the cost log; keep test runs out of the real one.
process.env.ROUTELIO_COST_LOG = join(dir, "run-task.jsonl");

try {
	// ── The meter adds up by part and in total ──────────────────────
	{
		const m = new TaskCostMeter();
		m.add("agent", "gpt-5.4-mini", usage(1000, 200, 5000, 0.002));
		m.add("agent", "gpt-5.4-mini", usage(500, 100, 6000, 0.001));
		m.add("check", "gpt-5.4-mini", usage(3000, 800, 0, 0.006));
		m.add("repair", "deepseek-v3.2", usage(100, 50, 0, 0.0005));
		const s = m.summary();
		check("agent calls counted", s.parts.agent?.calls === 2);
		check("agent tokens summed", s.parts.agent?.input === 1500 && s.parts.agent?.output === 300 && s.parts.agent?.cacheRead === 11000);
		check("agent cost summed", near(s.parts.agent?.usd ?? 0, 0.003));
		check("total covers every part", s.total.calls === 4 && near(s.total.usd, 0.0095));
		check("parts never used are absent", s.parts.own_up === undefined);
		check("every billed model listed once", s.models.length === 2 && s.models.includes("deepseek-v3.2"));
	}

	// ── A call with no usage (errored/aborted) is ignored, not a crash ──
	{
		const m = new TaskCostMeter();
		m.add("agent", "gpt-5.4-mini", undefined);
		check("missing usage counts nothing", m.summary().total.calls === 0);
	}

	// ── summary() is a snapshot, not a live view ────────────────────
	{
		const m = new TaskCostMeter();
		m.add("agent", "x", usage(1, 1, 0, 0.1));
		const before = m.summary();
		m.add("agent", "x", usage(1, 1, 0, 0.1));
		check("earlier summary unchanged by later calls", before.parts.agent?.calls === 1 && before.total.calls === 1);
	}

	// ── The log line ────────────────────────────────────────────────
	{
		const m = new TaskCostMeter();
		m.add("check", "x", usage(10, 5, 0, 0.0033));
		m.add("agent", "x", usage(20, 5, 100, 0.009));
		const line = formatCostLine(m.summary());
		check("line starts with total", line.startsWith("$0.0123 · 2 calls"), line);
		check("parts in loop order (agent before check)", line.indexOf("agent $0.0090 (1)") < line.indexOf("check $0.0033 (1)") && line.includes("check"), line);
		check("empty task still formats", formatCostLine(new TaskCostMeter().summary()).startsWith("$0.0000 · 0 calls"));
	}

	// ── clipRequest ─────────────────────────────────────────────────
	{
		check("short request kept, whitespace flattened", clipRequest("  open\n notepad ") === "open notepad");
		const long = clipRequest("a".repeat(500));
		check("long request clipped to 200 + ellipsis", long.length === 201 && long.endsWith("…"));
	}

	// ── recordTaskCost appends JSON lines, and never throws ─────────
	{
		const path = join(dir, "nested", "costs.jsonl");
		const base: CostRecord = {
			at: "2026-11-30T00:00:00.000Z",
			request: "type hello",
			historyMessages: 0,
			agentThinking: "low",
			checkerThinking: "medium",
			actions: 1,
			repairs: 0,
			verdict: "achieved",
			cost: new TaskCostMeter().summary(),
		};
		await recordTaskCost(base, path);
		await recordTaskCost({ ...base, request: "second" }, path);
		const lines = readFileSync(path, "utf8").trim().split("\n");
		check("one line per task, folder created", lines.length === 2);
		check("lines are valid JSON", JSON.parse(lines[1]).request === "second");

		let threw = false;
		try {
			// A directory can't be appended to: must log a warning, not throw.
			await recordTaskCost(base, dir);
		} catch {
			threw = true;
		}
		check("unwritable path does not throw", !threw);
	}

	// ── runTask bills agent replies and logs even when it throws ────
	{
		const { runTask } = await import("../src/run-task.js");
		const logPath = process.env.ROUTELIO_COST_LOG as string;

		function fakeAgent(replies: Array<{ usage: Usage; stopReason?: string }>): Agent {
			const listeners: Array<(e: AgentEvent) => void> = [];
			const state = { messages: [] as unknown[], thinkingLevel: "low" };
			return {
				state,
				subscribe(fn: (e: AgentEvent) => void) {
					listeners.push(fn);
					return () => listeners.splice(listeners.indexOf(fn), 1);
				},
				setThinkingLevel(l: string) {
					state.thinkingLevel = l;
				},
				async prompt() {
					for (const r of replies) {
						const message = {
							role: "assistant",
							model: "gpt-5.4-mini",
							usage: r.usage,
							stopReason: r.stopReason ?? "stop",
							errorMessage: r.stopReason === "error" ? "boom" : undefined,
							content: [],
						};
						state.messages.push(message);
						for (const l of [...listeners]) l({ type: "message_end", message } as unknown as AgentEvent);
					}
				},
			} as unknown as Agent;
		}

		const model = {} as Model<Api>;
		const done = await runTask(
			fakeAgent([{ usage: usage(100, 20, 0, 0.001) }, { usage: usage(50, 10, 900, 0.0005) }]),
			model,
			"key",
			"what's open?",
			"what's open?",
		);
		check("question: both agent replies billed to agent", done.cost.parts.agent?.calls === 2 && near(done.cost.total.usd, 0.0015));
		check("question: no check billed", done.cost.parts.check === undefined && done.check === null);

		let threw = false;
		try {
			await runTask(fakeAgent([{ usage: usage(10, 0, 0, 0.0002), stopReason: "error" }]), model, "key", "click it", "click it");
		} catch {
			threw = true;
		}
		check("errored task still throws", threw);

		const logged = readFileSync(logPath, "utf8").trim().split("\n").map((l) => JSON.parse(l));
		check("both tasks logged", logged.length === 2);
		check("logged question has its cost and no error", logged[0].request === "what's open?" && near(logged[0].cost.total.usd, 0.0015) && logged[0].error === undefined);
		check("errored task logged with its error and its billed call", logged[1].error === "boom" && logged[1].cost.total.calls === 1);
	}
} finally {
	rmSync(dir, { recursive: true, force: true });
}

console.log(failures === 0 ? "\nAll passed." : `\n${failures} failed.`);
process.exit(failures === 0 ? 0 : 1);
