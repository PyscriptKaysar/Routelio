/**
 * Screen context tool - retrieve current UI state from UIA trees
 *
 * Reason: Reads the latest UIA tree captured by the engine from the DB,
 * prunes non-interactive nodes, and formats as compact indented text
 * (following OpenClaw/Terminator's format) instead of verbose JSON.
 * Compact text is 3-5x more token-efficient than JSON.
 */

import { Type, type Static } from "@sinclair/typebox";
import type { AgentTool } from "@mariozechner/pi-agent-core";
import Database from "better-sqlite3";
import { getDbPath } from "./db-path.js";
import { snapshot, type Snapshot } from "./engine-client.js";
import { flattenAttributes, renderTree, type RawUiaNode } from "./screen-utils.js";
import { revealLine } from "./reveal.js";

// TypeBox schema for get_screen_context parameters
const GetScreenContextParams = Type.Object({
	windowFilter: Type.Optional(
		Type.String({
			description: "Optional window name filter to get a specific window's UIA tree",
		}),
	),
	live: Type.Optional(
		Type.Boolean({
			description:
				"Capture the window fresh RIGHT NOW instead of reading the last stored capture. " +
				"Set true when the answer depends on the current state — questions with 'right now', " +
				"'currently', 'yet', 'still', or about things that change on their own (terminals, " +
				"chats, inboxes, timers, downloads) — and ALWAYS before acting on a window: only a live " +
				"read gives each element the #ref that click_element and type_text need. " +
				"Requires windowFilter. Slower (0.2-5s), so leave it off for static content you only want to read.",
		}),
	),
});

type GetScreenContextParams = Static<typeof GetScreenContextParams>;

interface ScreenContextDetails {
	timestamp: string;
	windowName: string;
	appName: string;
	treeSize: number;
	prunedTreeSize: number;
	visibleWindowCount: number;
	/** Where the tree came from — a fresh capture or the stored one. */
	source: "live" | "database";
	/** How old the data is, in ms. 0 for a live capture. */
	ageMs: number;
}

// Reason: Size caps stop a huge tree (a VS Code tree is ~370k tokens) from
// blowing the LLM context. Content itself is never pruned (text/value/name are
// kept). Small budget for the whole-screen overview, larger when scoped to one
// window (windowFilter set) so content reads stay complete for normal apps.
const OVERVIEW_MAX_CHARS = 15_000;
const SCOPED_MAX_CHARS = 40_000;

/**
 * The capture timestamp, in the USER'S local time.
 *
 * Reason: the engine stores UTC (`Utc::now()` in db.rs, `to_rfc3339()` in
 * http.rs) — correct for storage, wrong to show the model. The model has no
 * clock of its own and reads this line as the current time, so a raw UTC
 * string made it answer "it's 11:19 AM" when the user's clock said 7:19 PM.
 * Storage stays UTC; only what the model is shown is localised.
 */
export function formatLocalTime(iso: string): string {
	const d = new Date(iso);
	// Reason: never swallow an unparseable value — showing the raw string is
	// better than showing "Invalid Date" or nothing at all.
	if (Number.isNaN(d.getTime())) return iso;
	// Reason: the "sv-SE" locale formats as "YYYY-MM-DD HH:mm:ss" — ISO-shaped
	// and unambiguous, but rendered in the machine's local timezone.
	return d.toLocaleString("sv-SE", { hour12: false });
}

/**
 * Human-readable age. The LLM has no clock, so a raw ISO timestamp tells it
 * nothing — it needs to be told "3 minutes ago" explicitly.
 */
function formatAge(ms: number): string {
	if (ms < 5_000) return "just now";
	if (ms < 90_000) return `${Math.round(ms / 1000)} seconds ago`;
	if (ms < 90 * 60_000) return `${Math.round(ms / 60_000)} minutes ago`;
	return `${Math.round(ms / 3_600_000)} hours ago`;
}

// Reason: beyond this, stored data is likely to be wrong for anything that
// changes on its own, so the model is told to distrust it rather than assert it.
const STALE_THRESHOLD_MS = 30_000;

/**
 * Get the latest screen context from the database.
 * Queries the UIA tree (and optionally OCR text) without triggering new captures.
 */
export const getScreenContext: AgentTool<typeof GetScreenContextParams, ScreenContextDetails> = {
	name: "get_screen_context",
	label: "Get Screen Context",
	description:
		"Read the text and UI elements visible on the user's screen. Returns buttons, links, text content, " +
		"input fields, and other interactive elements. For a question about a SPECIFIC app's content " +
		"(e.g. 'read my Notepad', 'what's in VS Code'), pass windowFilter with that app/window name to scope " +
		"to that window and return its full content. Without windowFilter you get an overview of the focused window. " +
		"IMPORTANT: by default this returns the last STORED capture, which may be minutes old — the user has to " +
		"focus Routelio to talk to you, so the window they're asking about is never the one being captured. " +
		"Every response tells you how old the data is. If the question depends on the CURRENT state " +
		"('right now', 'currently', 'yet', 'still') or the window changes on its own (terminal, chat, inbox, " +
		"download, timer), pass live: true together with windowFilter to capture it fresh. " +
		"A live read also labels every element with a ref (#e12) — required before click_element / type_text.",
	parameters: GetScreenContextParams,

	async execute(_toolCallId, params, signal, onUpdate) {
		if (signal?.aborted) throw new Error("Operation aborted");

		// Reason: a live capture bypasses the DB entirely — it walks the window's
		// UIA tree right now. Only meaningful when we know which window to target.
		let live: Snapshot | null = null;
		let liveError: string | null = null;
		if (params.live && params.windowFilter) {
			const outcome = await snapshot(params.windowFilter, signal);
			if (outcome.ok) live = outcome.snapshot;
			else liveError = outcome.error;
		} else if (params.live) {
			liveError = "live: true needs windowFilter — name the window to capture.";
		}

		const db = new Database(getDbPath(), { readonly: true, fileMustExist: true });

		try {
			let query = `
				SELECT id, timestamp, window_name, app_name, tree_json
				FROM uia_trees
			`;
			const params_arr: any[] = [];

			if (params.windowFilter) {
				query += " WHERE window_name LIKE ?";
				params_arr.push(`%${params.windowFilter}%`);
			}

			query += " ORDER BY timestamp DESC LIMIT 1";

			const row = db.prepare(query).get(...params_arr) as
				| { id: number; timestamp: string; window_name: string; app_name: string; tree_json: string }
				| undefined;

			if (!row && !live) {
				// Reason: distinguish "nothing captured at all" from "that window
				// isn't open" — otherwise the model blames the engine and gives up
				// when it should just try a different window name.
				const text = liveError
					? `Could not read "${params.windowFilter ?? "the screen"}" live: ${liveError}`
					: params.windowFilter
						? `No window matching "${params.windowFilter}" was found — it may not be open right now. ` +
							`Use list_windows to see what's actually open.`
						: "No screen context available. The capture engine may not be running.";
				return {
					content: [{ type: "text" as const, text }],
					details: {
						timestamp: new Date().toISOString(),
						windowName: "",
						appName: "",
						treeSize: 0,
						prunedTreeSize: 0,
						visibleWindowCount: 0,
						source: "database",
						ageMs: 0,
					},
				};
			}

			// Reason: a live capture is current by definition, so it wins over the
			// stored row whenever we managed to get one.
			const usingLive = live !== null;
			const rawTree: RawUiaNode = usingLive ? live!.tree : JSON.parse(row!.tree_json);
			const windowName = (usingLive ? live!.windowName : row!.window_name) ?? "";
			const appName = (usingLive ? live!.appName : row!.app_name) ?? "";
			const timestamp = usingLive ? live!.capturedAt : row!.timestamp;
			const treeSize = usingLive ? JSON.stringify(live!.tree).length : row!.tree_json.length;
			const ageMs = usingLive ? 0 : Math.max(0, Date.now() - new Date(row!.timestamp).getTime());

			// Reason: compact format + a char cap (small for overview, larger when
			// scoped to a window) so one call can't blow the context window.
			const charBudget = params.windowFilter ? SCOPED_MAX_CHARS : OVERVIEW_MAX_CHARS;
			const compactText = renderTree(rawTree, charBudget);

			// Reason: the model has no clock, so a raw timestamp means nothing to it.
			// State the age in words, and say outright when the data can't be trusted
			// as current — being honest beats confidently reporting a stale screen.
			const freshness = usingLive
				? "**Freshness**: captured live just now — this IS the current state."
				: ageMs > STALE_THRESHOLD_MS
					? `**Freshness**: ⚠️ STORED capture from ${formatAge(ageMs)}. This is NOT necessarily current. ` +
						`If the answer depends on what the window shows right now, call this tool again with live: true.`
					: `**Freshness**: stored capture from ${formatAge(ageMs)}.`;

			// Reason: the absolute timestamp is kept because the model uses it as its
			// only clock — removing it broke "what time is it now?". It is shown in
			// LOCAL time (see formatLocalTime) because the model reads it as the
			// current time and the engine stores UTC. The relative freshness line
			// below is what stops it treating stale data as current; the two do
			// different jobs, so both stay.
			const contentParts: string[] = [
				`**Screen Context** (captured at ${formatLocalTime(timestamp)}, the user's local time)`,
				`**Window**: ${windowName}`,
				`**Application**: ${appName}`,
				freshness,
			];

			if (liveError) {
				contentParts.push(
					`**Note**: a live capture was requested but failed — ${liveError} ` +
						`Falling back to STORED data below, which has no refs and cannot be acted on.`,
				);
			}

			// Reason: include visible windows from frame_context so the agent
			// knows what other apps are open (not just the foreground window).
			let visibleWindowCount = 0;
			const fcRow = db
				.prepare(
					`
				SELECT fc.focused_app, fc.focused_title, fc.visible_windows_json
				FROM frame_context fc
				ORDER BY fc.created_at DESC
				LIMIT 1
				`,
				)
				.get() as
				| { focused_app: string | null; focused_title: string | null; visible_windows_json: string }
				| undefined;

			if (fcRow) {
				const windows = JSON.parse(fcRow.visible_windows_json) as Array<{
					app_name: string;
					title: string;
					z: number;
				}>;
				visibleWindowCount = windows.length;

				if (windows.length > 0) {
					contentParts.push("");
					contentParts.push(`**Other visible windows** (${windows.length} total):`);
					for (const win of windows) {
						if (win.app_name === appName && win.title === windowName) continue;
						contentParts.push(`- ${win.app_name} — ${win.title}`);
					}
				}
			}

			// Reason: say outright whether this read can be acted on. Refs exist
			// only in live reads, and a model that doesn't know that will invent one.
			contentParts.push(
				"",
				usingLive
					? "**UI Tree** (live — the #e… after an element is its ref for click_element / type_text):"
					: "**UI Tree** (stored — no refs; read again with live: true before acting on this window):",
				compactText,
			);
			// Reason: only on live reads — they are the ones acted on. See reveal.ts.
			const reveal = usingLive ? revealLine(flattenAttributes(rawTree)) : "";
			if (reveal) contentParts.push("", reveal);

			// Reason: the OCR block that lived here queried `ocr_text`, which the
			// engine has never populated (OCR is disabled). It was a parameter the
			// model could set that always returned nothing — a wasted tool call.
			// Removed along with the `includeOcr` param.

			const details: ScreenContextDetails = {
				timestamp,
				windowName,
				appName,
				treeSize,
				prunedTreeSize: compactText.length,
				visibleWindowCount,
				source: usingLive ? "live" : "database",
				ageMs,
			};

			if (onUpdate) {
				onUpdate({
					content: [
						{
							type: "text" as const,
							text: `${usingLive ? "Live capture" : "Retrieved"} screen context: ${windowName}`,
						},
					],
					details,
				});
			}

			return {
				content: [{ type: "text" as const, text: contentParts.join("\n") }],
				details,
			};
		} finally {
			db.close();
		}
	},
};
