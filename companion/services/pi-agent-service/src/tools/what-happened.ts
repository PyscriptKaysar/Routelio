/**
 * what_happened — "what was I doing 30 minutes ago?"
 *
 * Reason: this is the question that failed live on 20 Sept, and it is not a
 * semantic question. The answer has no word-similarity to the query — it's a
 * timestamp lookup. Embedding search is the wrong instrument for it entirely
 * (docs/design/memory-layer.md Part 1 §2).
 *
 * So: plain SQL over the timeline. No embeddings, no API call, no cost.
 */

import { Type, type Static } from "@sinclair/typebox";
import type { AgentTool } from "@mariozechner/pi-agent-core";
import Database from "better-sqlite3";
import { getDbPath } from "./db-path.js";

const WhatHappenedParams = Type.Object({
	minutesAgo: Type.Optional(
		Type.Number({
			description:
				"How far back to look, in minutes. Default 60. Use 30 for 'the last half hour', 480 for 'today'.",
		}),
	),
	app: Type.Optional(
		Type.String({
			description:
				"Optional filter to one application, e.g. 'chrome', 'Code'. Leave out for everything.",
		}),
	),
	detail: Type.Optional(
		Type.Boolean({
			description:
				"Include a snippet of what was on each page/document. Default TRUE. Only set false when you want a bare list of apps and titles.",
		}),
	),
});

interface WhatHappenedDetails {
	entryCount: number;
	minutesAgo: number;
	app: string | null;
	spanMinutes: number;
}

interface Row {
	started_at: string;
	ended_at: string;
	app: string;
	window: string | null;
	url: string | null;
	text: string | null;
}

/** "7:04 PM" in the user's local time. */
function clock(iso: string): string {
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return iso;
	return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

function durationMins(a: string, b: string): number {
	const ms = new Date(b).getTime() - new Date(a).getTime();
	return Number.isFinite(ms) ? Math.max(0, Math.round(ms / 60000)) : 0;
}

export const whatHappened: AgentTool<typeof WhatHappenedParams, WhatHappenedDetails> = {
	name: "what_happened",
	label: "What Happened",
	description:
		"What the user was doing during a past time window — apps, documents and web pages in order, with durations AND the text that was on each page. Use for ANY question about the past: 'what was I doing 30 minutes ago', 'what did I do today', 'what sites did I look at'. " +
		"The timeline DOES record page content, not just titles — so it can answer 'what was I reading about'. If a snippet here is truncated or you need more of a specific page, call search_memory with a keyword from it. " +
		"Never tell the user their activity wasn't recorded without searching first.",
	parameters: WhatHappenedParams,

	async execute(_toolCallId, params, signal) {
		if (signal?.aborted) throw new Error("Operation aborted");

		const minutesAgo = Math.max(1, Math.min(params.minutesAgo ?? 60, 60 * 24 * 14));
		const app = params.app ?? null;
		const detail = params.detail ?? true;

		let db: Database.Database;
		try {
			db = new Database(getDbPath(), { readonly: true, fileMustExist: true });
		} catch {
			return {
				content: [
					{
						type: "text" as const,
						text: "No activity database found — the engine may not have run yet.",
					},
				],
				details: { entryCount: 0, minutesAgo, app, spanMinutes: 0 },
			};
		}

		try {
			// Reason: a row counts if its session OVERLAPS the window, not only if
			// it started inside it — something you began 40 minutes ago and were
			// still doing 10 minutes ago is exactly what "what was I doing" means.
			const rows = db
				.prepare(
					`SELECT started_at, ended_at, app, window, url, text
					 FROM timeline
					 -- julianday() on BOTH sides, never a string compare: stored stamps are
					 -- ISO with a 'T', datetime('now') uses a space, and as text 'T' sorts
					 -- above ' ' — so any row from today looked newer than any cutoff today.
					 WHERE julianday(ended_at) >= julianday('now', ?)
					   AND (? IS NULL OR app = ?)
					 ORDER BY started_at ASC`,
				)
				.all(`-${minutesAgo} minutes`, app, app) as Row[];

			if (rows.length === 0) {
				// Reason: be explicit that nothing was RECORDED, rather than implying
				// nothing happened. Never reconstruct a plausible afternoon from
				// thin air — memory-layer.md Part 2 rule 4.
				const total = (
					db.prepare("SELECT COUNT(*) AS n FROM timeline").get() as { n: number }
				).n;
				return {
					content: [
						{
							type: "text" as const,
							text:
								total === 0
									? "Nothing is recorded in the activity timeline yet — it may have only just started running. I can't tell you what you were doing, and I'd rather say so than guess."
									: `No recorded activity in the last ${minutesAgo} minutes${app ? ` for ${app}` : ""}. The timeline holds ${total} entries outside that window — try a longer range.`,
						},
					],
					details: { entryCount: 0, minutesAgo, app, spanMinutes: 0 },
				};
			}

			// Reason: MERGE consecutive captures of the same window into one entry.
			// Measured: 78 raw rows collapse to 19. Without this the model is handed
			// dozens of near-identical rows and a ~6-line snippet of each, which is
			// what made it report "only the page title was captured" when the module
			// name sat at line 20 of the stored text. Fewer entries buys a far bigger
			// snippet for each at the same total cost.
			interface Entry {
				started: string;
				ended: string;
				app: string;
				window: string;
				url: string | null;
				text: string;
				captures: number;
			}

			const entries: Entry[] = [];
			for (const r of rows) {
				const prev = entries[entries.length - 1];
				const title = r.window?.trim() ?? "";
				if (prev && prev.app === r.app && prev.window === title) {
					prev.ended = r.ended_at;
					prev.captures++;
					// Reason: keep the FULLEST capture of the page, not the first.
					// A page part-way through loading produces a short one.
					if ((r.text ?? "").length > prev.text.length) prev.text = r.text ?? "";
					if (!prev.url && r.url) prev.url = r.url;
				} else {
					entries.push({
						started: r.started_at,
						ended: r.ended_at,
						app: r.app,
						window: title,
						url: r.url,
						text: r.text ?? "",
						captures: 1,
					});
				}
			}

			const lines: string[] = [
				`Activity in the last ${minutesAgo} minutes (${entries.length} entries from ${rows.length} captures, oldest first):`,
				"",
			];

			// Reason: bound the whole result, not just each snippet. A long range
			// must degrade to titles rather than blowing the context window.
			const PER_ENTRY_CHARS = 1000;
			const TOTAL_CHARS = 24_000;
			let spent = 0;
			let trimmedEntries = 0;

			for (const e of entries) {
				const mins = durationMins(e.started, e.ended);
				const span =
					mins >= 1 ? `${clock(e.started)}–${clock(e.ended)} (${mins}m)` : clock(e.started);
				const title = e.window || "(untitled)";
				lines.push(`${span}  [${e.app}] ${title}`);
				if (e.url) lines.push(`    ${e.url}`);

				if (!detail || !e.text) continue;
				if (spent >= TOTAL_CHARS) {
					trimmedEntries++;
					continue;
				}

				// Reason: take whole lines up to the budget. The useful content on a
				// real page sits below the navigation, so the snippet has to be deep
				// enough to reach it — 6 lines was not.
				const acc: string[] = [];
				let used = 0;
				for (const line of e.text.split("\n")) {
					if (used + line.length + 1 > PER_ENTRY_CHARS) break;
					acc.push(line);
					used += line.length + 1;
				}
				if (acc.length > 0) {
					spent += used;
					const more = e.text.length > used ? " […more recorded]" : "";
					lines.push(`    ${acc.join(" · ")}${more}`);
				}
			}

			if (detail) {
				lines.push("");
				if (trimmedEntries > 0) {
					lines.push(
						`(${trimmedEntries} older entries listed without their text to stay within limits.)`,
					);
				}
				lines.push(
					"(Snippets are the recorded page text, truncated. For more of any one page, call search_memory with a distinctive word from it.)",
				);
			}

			const spanMinutes = durationMins(entries[0].started, entries[entries.length - 1].ended);

			return {
				content: [{ type: "text" as const, text: lines.join("\n") }],
				details: { entryCount: entries.length, minutesAgo, app, spanMinutes },
			};
		} finally {
			db.close();
		}
	},
};
