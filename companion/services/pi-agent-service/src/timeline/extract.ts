/**
 * Turn a captured UIA tree into one timeline record.
 *
 * Reason: the timeline stores what the user was doing, not the full internal
 * state of an application. A VS Code capture is 2.75 MB of tree JSON; almost
 * none of it is a memory. See docs/design/memory-layer.md Part 1 §3.
 *
 * Three jobs here, in order:
 *   1. pull out the few things that matter — app, window, url, readable text
 *   2. strip what must never be stored (auth tokens, private windows)
 *   3. leave boilerplate detection to boilerplate.ts, which needs history
 */

import crypto from "node:crypto";

export interface TimelineRecord {
	app: string;
	window: string;
	url: string | null;
	text: string;
}

/**
 * Hard cap on the text stored per timeline row.
 *
 * Reason: measured — a VS Code capture produced a 514 KB timeline row, because
 * its Document node holds the entire editor buffer. Four of those is 1.8 MB for
 * one minute of work, which would exhaust a 1 GB budget in hours and make the
 * rows unreadable anyway.
 *
 * A memory record does not need the whole document. If the user wants the
 * full contents of a file they had open, that's a live read of the file, not a
 * memory.
 *
 * Why 16 KB and not the original 4 KB: measured 29 Sept 2026 on a course
 * session (see TASK.md). The first 4 KB of a real page is navigation — the
 * course-outline sidebar — so the lesson body and the lab questions were cut
 * from every one of 52–201 captures and never reached memory. At 16 KB they
 * survive, for 2.9x the storage (~1.5 MB/hour, ~84 MB/week against a 1 GB
 * budget). Disk was never the constraint.
 *
 * This still keeps the FIRST 16 KB. Dropping navigation before capping would
 * fix the cause rather than the symptom; that is not done here.
 */
export const MAX_TEXT_CHARS = 16_000;

/** Truncate stored text, marking it so nothing silently looks complete. */
export function capText(text: string): string {
	if (text.length <= MAX_TEXT_CHARS) return text;
	return `${text.slice(0, MAX_TEXT_CHARS)}
… [truncated]`;
}

/** Stable identity of a stored record — used to collapse unchanged screens. */
export function contentHashOf(
	app: string,
	windowName: string,
	url: string | null,
	text: string,
): string {
	// Reason: join on NUL so a value containing the separator can't collide
	// with the next field. Built via fromCharCode so no control character
	// ends up literally in this source file.
	const SEP = String.fromCharCode(0);
	return crypto
		.createHash("sha256")
		.update([app, windowName, url ?? "", text].join(SEP))
		.digest("hex");
}

interface RawUiaNode {
	attributes?: {
		role?: string;
		name?: string;
		value?: string;
		text?: string;
		[key: string]: unknown;
	};
	children?: RawUiaNode[];
}

// Reason: a window title is the one signal we get that the user is deliberately
// browsing without a trace. Recording it anyway would be a betrayal, and it is
// the failure that forced Microsoft to rebuild Recall. Matched case-insensitively
// against the window title.
const PRIVATE_WINDOW_MARKERS = [
	"incognito",
	"inprivate",
	"private browsing",
	"private window",
];

// Reason: field names that indicate a secret. UIA usually masks password values,
// but "usually" is not a guarantee worth taking with someone's credentials.
const SECRET_FIELD_MARKERS = ["password", "passcode", "pin", "cvv", "secret", "token"];

/** True if this window must never be recorded at all. */
export function isPrivateWindow(windowName: string): boolean {
	const lower = windowName.toLowerCase();
	return PRIVATE_WINDOW_MARKERS.some((m) => lower.includes(m));
}

/**
 * Strip everything after the path.
 *
 * Reason: measured on real data — a Cisco login URL in the founder's own capture
 * carried a base64 auth blob in `client_data`. Query strings and fragments are
 * where credentials live, and they are almost never what makes a page memorable.
 * The path alone is enough to recognise where you were.
 */
export function cleanUrl(raw: string): string | null {
	const trimmed = raw.trim();
	if (!trimmed) return null;
	try {
		const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
			? trimmed
			: `https://${trimmed}`;
		const u = new URL(withScheme);
		const path = u.pathname === "/" ? "" : u.pathname.replace(/\/+$/, "");
		return `${u.hostname}${path}`;
	} catch {
		// Reason: not a parseable URL — keep the bare token, minus anything that
		// looks like a query string, rather than dropping the signal entirely.
		return trimmed.split(/[?#]/)[0] || null;
	}
}

function isSecretField(name: string): boolean {
	const lower = name.toLowerCase();
	return SECRET_FIELD_MARKERS.some((m) => lower.includes(m));
}

/** Depth-first walk collecting the parts of a tree worth remembering. */
function walk(
	node: RawUiaNode,
	out: { lines: string[]; url: string | null },
	depth = 0,
): void {
	// Reason: guard against a pathological tree rather than trusting the walker.
	if (depth > 60) return;

	const a = node.attributes;
	if (a) {
		const role = (a.role ?? "").toLowerCase();
		const name = a.name ?? "";
		const value = a.value ?? "";
		const text = a.text ?? "";

		if (role === "edit" && isSecretField(name)) {
			// Reason: skip the node AND its children — never descend into a
			// credential field looking for more text.
			return;
		}

		if (role === "document" && text) {
			if (name) out.lines.push(name);
			for (const line of text.split("\n")) out.lines.push(line);
		} else if (role === "edit" && value && name.toLowerCase().includes("address")) {
			out.url ??= cleanUrl(value);
		} else if ((role === "tab" || role === "tabitem") && name) {
			out.lines.push(name);
		}
	}

	if (node.children) {
		for (const child of node.children) walk(child, out, depth + 1);
	}
}

/**
 * Build a timeline record from a stored UIA tree.
 * Returns null when there is nothing worth remembering, or when the window is
 * one we must not record.
 */
export function toTimelineRecord(
	treeJson: string,
	windowName: string,
	appName: string,
): TimelineRecord | null {
	if (isPrivateWindow(windowName)) return null;

	let root: RawUiaNode;
	try {
		root = JSON.parse(treeJson);
	} catch {
		return null;
	}

	const out: { lines: string[]; url: string | null } = { lines: [], url: null };
	walk(root, out);

	// Reason: collapse whitespace and drop one-or-two character fragments — UIA
	// trees are full of single-glyph icon labels that carry no meaning in text.
	const seen = new Set<string>();
	const lines: string[] = [];
	for (const raw of out.lines) {
		const line = raw.replace(/\s+/g, " ").trim();
		if (line.length < 3) continue;
		// Reason: within a single capture the same label often appears many
		// times (menus, repeated controls). Keep the first occurrence only.
		if (seen.has(line)) continue;
		seen.add(line);
		lines.push(line);
	}

	const text = lines.join("\n");
	// Reason: a window with a title but no readable content is still a fact
	// worth recording ("you were in Calculator"), so an empty body is allowed —
	// but a record with neither title nor text is noise.
	if (!text && !windowName.trim()) return null;

	return {
		app: appName || "unknown",
		window: windowName || "",
		url: out.url,
		text,
	};
}
