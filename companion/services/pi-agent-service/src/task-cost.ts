/**
 * What one chat task cost, split by the part of the loop that spent it.
 *
 * Reason: the action layer got noticeably more expensive on this branch and
 * nothing measured where the money went: agent steps (with thinking), the
 * result check, a repair, or the "own up" message. Without numbers, every
 * model or design change (cheaper models, screenshots) is a guess.
 *
 * Note: OpenAI counts reasoning tokens inside `output`, so thinking cost
 * shows up as output cost here; pi-ai doesn't report it separately.
 */

import { appendFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import type { Usage } from "@mariozechner/pi-ai";

/** Which part of runTask made the model call. */
export type CostPart = "agent" | "check" | "repair" | "own_up";

export interface PartCost {
	calls: number;
	/** Uncached input tokens. */
	input: number;
	/** Output tokens, reasoning included. */
	output: number;
	cacheRead: number;
	usd: number;
}

export interface TaskCost {
	parts: Partial<Record<CostPart, PartCost>>;
	total: PartCost;
	/** Every model id that was billed, e.g. ["gpt-5.4-mini"]. */
	models: string[];
}

function emptyPart(): PartCost {
	return { calls: 0, input: 0, output: 0, cacheRead: 0, usd: 0 };
}

function addTo(p: PartCost, usage: Usage): void {
	p.calls += 1;
	p.input += usage.input;
	p.output += usage.output;
	p.cacheRead += usage.cacheRead;
	p.usd += usage.cost.total;
}

/** Adds up the usage of every model call in one task. */
export class TaskCostMeter {
	private parts: Partial<Record<CostPart, PartCost>> = {};
	private total = emptyPart();
	private models = new Set<string>();

	add(part: CostPart, model: string, usage: Usage | undefined): void {
		// Reason: an errored or aborted call can arrive without usage; count
		// nothing rather than crash the task over bookkeeping.
		if (!usage) return;
		const p = (this.parts[part] ??= emptyPart());
		addTo(p, usage);
		addTo(this.total, usage);
		if (model) this.models.add(model);
	}

	summary(): TaskCost {
		return {
			parts: structuredClone(this.parts),
			total: { ...this.total },
			models: [...this.models],
		};
	}
}

const PART_ORDER: CostPart[] = ["agent", "check", "repair", "own_up"];

function usd(n: number): string {
	return `$${n.toFixed(4)}`;
}

/** One readable line, e.g. "$0.0123 · 6 calls · agent $0.0090 (4) · check $0.0033 (1)". */
export function formatCostLine(cost: TaskCost): string {
	const head = `${usd(cost.total.usd)} · ${cost.total.calls} calls · ${cost.total.input} in / ${cost.total.output} out / ${cost.total.cacheRead} cached`;
	const parts = PART_ORDER.filter((k) => cost.parts[k]).map((k) => {
		const p = cost.parts[k] as PartCost;
		return `${k} ${usd(p.usd)} (${p.calls})`;
	});
	return parts.length > 0 ? `${head} · ${parts.join(" · ")}` : head;
}

export interface CostRecord {
	at: string;
	/** The user's words, clipped: enough to recognise the task, not a transcript. */
	request: string;
	/** Messages already in the conversation when the task started (history is re-sent every call). */
	historyMessages: number;
	agentThinking: string;
	checkerThinking: string;
	actions: number;
	repairs: number;
	verdict: string | null;
	/** Set when the task threw (a model error, or stopped by the user). */
	error?: string;
	cost: TaskCost;
}

const REQUEST_CLIP = 200;

export function clipRequest(request: string): string {
	const flat = request.replace(/\s+/g, " ").trim();
	return flat.length > REQUEST_CLIP ? `${flat.slice(0, REQUEST_CLIP)}…` : flat;
}

/** Where task costs are appended, one JSON object per line. */
export function costLogPath(): string {
	return process.env.ROUTELIO_COST_LOG || fileURLToPath(new URL("../logs/task-costs.jsonl", import.meta.url));
}

/**
 * Log one task: a line on stderr, a JSON line in the cost log.
 * Never throws. A cost log that can't be written must not fail the task.
 * Reason: stderr, not stdout: the app reads the agent's port from stdout.
 */
export async function recordTaskCost(record: CostRecord, path = costLogPath()): Promise<void> {
	console.error(`[cost] ${formatCostLine(record.cost)} · "${clipRequest(record.request).slice(0, 60)}"`);
	try {
		await mkdir(dirname(path), { recursive: true });
		await appendFile(path, `${JSON.stringify(record)}\n`, "utf8");
	} catch (err) {
		console.error(`[cost] could not write ${path}: ${err instanceof Error ? err.message : String(err)}`);
	}
}
