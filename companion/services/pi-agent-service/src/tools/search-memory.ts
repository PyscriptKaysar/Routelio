/**
 * search_memory — keyword search over the recorded activity timeline.
 *
 * Reason: this used to run hybrid vector+BM25 search over embedded UIA trees.
 * That index is dead by design — embedding raw captures costs ~13.2M tokens/hour
 * against a 500K/day cap, stalled after one VS Code capture, and left this tool
 * searching three stale trees (docs/design/memory-layer.md Part 4).
 *
 * It now searches the timeline via FTS5/BM25. Local, instant, free. Semantic
 * search returns when there is something worth embedding — the periodic
 * summaries of Tier 2 — rather than raw screen fragments.
 *
 * For "what was I doing at some time", use what_happened instead; that's a
 * time query and keyword search is the wrong tool for it.
 */

import { Type, type Static } from "@sinclair/typebox";
import type { AgentTool } from "@mariozechner/pi-agent-core";
import Database from "better-sqlite3";
import { getDbPath } from "./db-path.js";

const SearchMemoryParams = Type.Object({
	query: Type.String({
		description:
			'What to look for — words the user would have seen on screen ("ENOENT", "budget spreadsheet", "cisco netacad"). Matches page text, window titles and URLs.',
	}),
	timeRange: Type.Optional(
		Type.String({
			description:
				'How far back to search: "30 minutes", "2 hours", "today", "3 days". Default: 24 hours.',
		}),
	),
	limit: Type.Optional(
		Type.Number({ description: "Maximum results (default 10, max 50)." }),
	),
});

interface SearchMemoryDetails {
	resultCount: number;
	query: string;
	timeRange: string;
}

/** Human time range → SQLite datetime modifier. */
function parseTimeRange(input: string): string {
	const lower = input.toLowerCase().trim();
	if (lower === "today") return "start of day";
	const m = lower.match(
		/^(\d+)\s*(minute|minutes|min|mins|hour|hours|hr|hrs|day|days|week|weeks)$/,
	);
	if (m) {
		const n = Number.parseInt(m[1], 10);
		const unit = m[2];
		if (unit.startsWith("min")) return `-${n} minutes`;
		if (unit.startsWith("hour") || unit.startsWith("hr")) return `-${n} hours`;
		if (unit.startsWith("day")) return `-${n} days`;
		if (unit.startsWith("week")) return `-${n * 7} days`;
	}
	return "-24 hours";
}

/**
 * Escape user text for FTS5 MATCH.
 *
 * Reason: FTS5 treats characters like `-`, `"` and `*` as operators, so a query
 * containing them is a syntax error rather than a search. Quoting each term
 * makes any input safe and keeps it a plain AND-of-terms search.
 */
function toFtsQuery(raw: string): string {
	const terms = raw
		.split(/\s+/)
		.map((t) => t.replace(/["']/g, "").trim())
		.filter((t) => t.length > 0);
	if (terms.length === 0) return '""';
	return terms.map((t) => `"${t}"`).join(" ");
}

function clock(iso: string): string {
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return iso;
	return d.toLocaleString(undefined, {
		month: "short",
		day: "numeric",
		hour: "numeric",
		minute: "2-digit",
	});
}

export const searchMemory: AgentTool<typeof SearchMemoryParams, SearchMemoryDetails> = {
	name: "search_memory",
	label: "Search Memory",
	description:
		"Find something specific the user saw earlier, by keyword — an error message, a page, a URL, a phrase from a document. Searches recorded screen activity. For 'what was I doing at some point in time' use what_happened instead; this tool matches words, not times.",
	parameters: SearchMemoryParams,

	async execute(_toolCallId, params, signal) {
		if (signal?.aborted) throw new Error("Operation aborted");

		const limit = Math.min(params.limit ?? 10, 50);
		const timeRange = params.timeRange ?? "24 hours";
		const modifier = parseTimeRange(timeRange);

		let db: Database.Database;
		try {
			db = new Database(getDbPath(), { readonly: true, fileMustExist: true });
		} catch {
			return {
				content: [
					{ type: "text" as const, text: "No activity database found yet." },
				],
				details: { resultCount: 0, query: params.query, timeRange },
			};
		}

		try {
			const rows = db
				.prepare(
					`SELECT t.started_at, t.ended_at, t.app, t.window, t.url, t.text
					 FROM timeline_fts f
					 JOIN timeline t ON t.id = f.rowid
					 WHERE timeline_fts MATCH ?
					   -- julianday on both sides — see what-happened.ts for why.
					   AND julianday(t.ended_at) >= julianday('now', ?)
					 ORDER BY bm25(timeline_fts) ASC
					 LIMIT ?`,
				)
				.all(toFtsQuery(params.query), modifier, limit) as {
				started_at: string;
				ended_at: string;
				app: string;
				window: string | null;
				url: string | null;
				text: string | null;
			}[];

			if (rows.length === 0) {
				return {
					content: [
						{
							type: "text" as const,
							text: `Nothing matching "${params.query}" in the last ${timeRange}. It may not have been recorded, or try a longer range or different words.`,
						},
					],
					details: { resultCount: 0, query: params.query, timeRange },
				};
			}

			// Reason: FTS ranks every capture separately, so a page you sat on for ten
			// minutes returns ten near-identical hits and eats the whole result budget.
			// Collapse by page — same app+window+url is the same page.
			const byPage = new Map<string, (typeof rows)[number]>();
			for (const r of rows) {
				const key = `${r.app}|${r.window ?? ""}|${r.url ?? ""}`;
				const prev = byPage.get(key);
				// Reason: keep the fullest capture of the page — a part-loaded one is shorter.
				if (!prev || (r.text ?? "").length > (prev.text ?? "").length) byPage.set(key, r);
			}
			const pages = [...byPage.values()];

			// Reason: this tool answers "what did that page say", so it hands over the
			// WHOLE stored record, not a snippet. Previously it returned 240 chars — and
			// picked them by finding the first line containing the query's first word,
			// which on a real page is a nav item or a table-of-contents entry. YouTube
			// comments sat at line 32 of 147 and were never shown; the model concluded
			// they weren't recorded.
			// The budget is checked BEFORE each page is added, and a stored row can be
			// up to 16 KB (timeline/extract.ts), so a result can reach about
			// TOTAL_CHARS + one row (~34k chars). Left that way on purpose: it is what
			// the model has been answering from (plans/10).
			const TOTAL_CHARS = 18_000;

			const lines = [
				`${pages.length} page(s) matching "${params.query}" in the last ${timeRange}` +
					`${rows.length > pages.length ? ` (from ${rows.length} captures)` : ""}:`,
			];

			let spent = 0;
			let omitted = 0;
			for (const r of pages) {
				lines.push("");
				lines.push(`--- ${clock(r.started_at)}  [${r.app}] ${r.window ?? "(untitled)"}`);
				if (r.url) lines.push(`    ${r.url}`);
				if (!r.text) continue;
				if (spent >= TOTAL_CHARS) {
					omitted++;
					continue;
				}
				lines.push(r.text);
				spent += r.text.length;
			}
			if (omitted > 0) {
				lines.push("");
				lines.push(`(${omitted} further matching page(s) not shown — narrow the query or the time range.)`);
			}

			return {
				content: [{ type: "text" as const, text: lines.join("\n") }],
				details: { resultCount: pages.length, query: params.query, timeRange },
			};
		} catch (err) {
			return {
				content: [
					{
						type: "text" as const,
						text: `Memory search failed: ${err instanceof Error ? err.message : String(err)}`,
					},
				],
				details: { resultCount: 0, query: params.query, timeRange },
			};
		} finally {
			db.close();
		}
	},
};
