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
				"chats, inboxes, timers, downloads). Requires windowFilter. Slower (0.2-5s), so leave " +
				"it off for static content like a file open in an editor.",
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

// Reason: keep nodes that carry meaning; drop pure layout containers.
const INTERACTIVE_ROLES = new Set([
	"button", "edit", "text", "link", "menuitem", "menu", "menubar",
	"tab", "tabitem", "listitem", "list", "combobox", "checkbox",
	"radiobutton", "slider", "progressbar", "treeitem", "tree",
	"toolbar", "statusbar", "titlebar", "document", "image",
]);

interface UiaNode {
	role?: string;
	name?: string;
	value?: string;
	text?: string;
	description?: string;
	label?: string;
	bounds?: { x: number; y: number; w: number; h: number };
	is_focused?: boolean;
	children?: UiaNode[];
	[key: string]: unknown;
}

// Rust engine stores UIA trees as {attributes: {role, name, ...}, children: [...]}
interface RawUiaNode {
	attributes?: Record<string, unknown>;
	children?: RawUiaNode[];
	[key: string]: unknown;
}

function flattenAttributes(raw: RawUiaNode): UiaNode {
	const { attributes, children, ...rest } = raw;
	const flat: UiaNode = { ...rest, ...(attributes ?? {}) };
	if (children && children.length > 0) {
		flat.children = children.map(flattenAttributes);
	}
	return flat;
}

function pruneTree(node: UiaNode): UiaNode | null {
	const prunedChildren: UiaNode[] = [];
	if (node.children) {
		for (const child of node.children) {
			const pruned = pruneTree(child);
			if (pruned) prunedChildren.push(pruned);
		}
	}

	const hasContent = !!(node.name || node.value || node.text || node.label);
	const isInteractive = !!(node.role && INTERACTIVE_ROLES.has(node.role.toLowerCase()));
	const isFocused = !!node.is_focused;

	if (hasContent || isInteractive || isFocused || prunedChildren.length > 0) {
		const result: UiaNode = { ...node };
		if (prunedChildren.length > 0) {
			result.children = prunedChildren;
		} else {
			delete result.children;
		}
		return result;
	}

	return null;
}

// Reason: Size caps stop a huge tree (a VS Code tree is ~370k tokens) from
// blowing the LLM context. Content itself is never pruned (text/value/name are
// kept). Small budget for the whole-screen overview, larger when scoped to one
// window (windowFilter set) so content reads stay complete for normal apps.
const MAX_TREE_DEPTH = 20;
const OVERVIEW_MAX_CHARS = 15_000;
const SCOPED_MAX_CHARS = 40_000;

// Reason: the engine exposes a live capture endpoint so we can read a window
// that isn't in the foreground. Needed because the user must focus Routelio to
// ask a question, which means the window they're asking about is never the one
// being captured by the 2s loop.
const ENGINE_URL = process.env.ROUTELIO_ENGINE_URL ?? "http://127.0.0.1:3041";

// Reason: a VS Code tree can take ~5s to walk. Allow for that, but don't hang
// the conversation if the engine is wedged.
const LIVE_CAPTURE_TIMEOUT_MS = 10_000;

interface LiveCaptureResult {
	windowName: string | null;
	appName: string | null;
	tree: RawUiaNode;
	capturedAt: string;
	tookMs: number;
}

/**
 * Ask the engine to capture a window right now.
 * Returns null if the engine is unreachable or no window matched — callers
 * fall back to the stored tree and report its age.
 */
async function captureLive(
	windowFilter: string,
	signal?: AbortSignal,
): Promise<LiveCaptureResult | null> {
	const timeout = AbortSignal.timeout(LIVE_CAPTURE_TIMEOUT_MS);
	const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;

	try {
		const res = await fetch(`${ENGINE_URL}/capture`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ window: windowFilter }),
			signal: combined,
		});
		if (!res.ok) return null;
		return (await res.json()) as LiveCaptureResult;
	} catch {
		// Engine not running, timed out, or no matching window.
		return null;
	}
}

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
 * Format a pruned UIA tree as compact indented text for LLM consumption.
 * Example: "[Button] Submit (focused)". Stops at maxDepth so deep subtrees
 * can't explode.
 */
function formatTreeCompact(node: UiaNode, depth = 0, maxDepth = MAX_TREE_DEPTH): string {
	const lines: string[] = [];
	const indent = "  ".repeat(depth);
	const role = node.role ?? "unknown";
	const name = node.name ?? "";

	const context: string[] = [];
	if (node.value) context.push(`value: ${node.value}`);
	if (node.text && node.text !== name) context.push(`text: ${node.text}`);
	if (node.is_focused) context.push("focused");

	const contextStr = context.length > 0 ? ` (${context.join(", ")})` : "";
	const nameStr = name ? ` ${name}` : "";

	lines.push(`${indent}[${role}]${nameStr}${contextStr}`);

	if (node.children && depth < maxDepth) {
		for (const child of node.children) {
			lines.push(formatTreeCompact(child, depth + 1, maxDepth));
		}
	}

	return lines.join("\n");
}

/**
 * Cap a compact-tree string to a char budget, cutting at a line boundary and
 * appending a marker (copied from OpenClaw's [...TRUNCATED] pattern).
 */
function capTreeText(text: string, maxChars: number): string {
	if (text.length <= maxChars) return text;
	const slice = text.slice(0, maxChars);
	const lastNl = slice.lastIndexOf("\n");
	const cut = lastNl > maxChars / 2 ? slice.slice(0, lastNl) : slice;
	const omitted = text.slice(cut.length).split("\n").filter((l) => l.trim()).length;
	return `${cut}\n[...truncated — ${omitted} more elements omitted. This window is very large; ask about a specific window (windowFilter) or a narrower area.]`;
}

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
		"download, timer), pass live: true together with windowFilter to capture it fresh.",
	parameters: GetScreenContextParams,

	async execute(_toolCallId, params, signal, onUpdate) {
		if (signal?.aborted) throw new Error("Operation aborted");

		// Reason: a live capture bypasses the DB entirely — it walks the window's
		// UIA tree right now. Only meaningful when we know which window to target.
		let live: LiveCaptureResult | null = null;
		let liveRequestedButFailed = false;
		if (params.live && params.windowFilter) {
			live = await captureLive(params.windowFilter, signal);
			liveRequestedButFailed = live === null;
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
				const text = params.windowFilter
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

			const flatTree = flattenAttributes(rawTree);
			const prunedTree = pruneTree(flatTree) ?? flatTree;

			// Reason: compact format + a char cap (small for overview, larger when
			// scoped to a window) so one call can't blow the context window.
			const charBudget = params.windowFilter ? SCOPED_MAX_CHARS : OVERVIEW_MAX_CHARS;
			const compactText = capTreeText(formatTreeCompact(prunedTree), charBudget);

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

			if (liveRequestedButFailed) {
				contentParts.push(
					`**Note**: a live capture was requested but failed (engine not running, or no ` +
						`visible window matched "${params.windowFilter}"). Falling back to stored data.`,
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

			contentParts.push("", "**UI Tree** (interactive/named elements):", compactText);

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
