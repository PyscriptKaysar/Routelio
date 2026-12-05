/**
 * Shared UIA tree helpers — flatten, prune, and format a tree for the model.
 *
 * Reason: one formatter for every place a tree is shown, so a ref the model
 * reads in a live snapshot looks exactly like the same ref in an action's
 * "what changed" list (the engine's `hands/diff.rs` prints the same shape).
 */

// ────────────────────────────────────────────────────────────
// UIA node types
// ────────────────────────────────────────────────────────────

export interface UiaNode {
	/** Ref stamped by the engine on LIVE snapshots only, e.g. "e12". */
	id?: string;
	role?: string;
	name?: string;
	value?: string;
	text?: string;
	description?: string;
	label?: string;
	bounds?: unknown;
	/** Present (false) only when the element is disabled. */
	enabled?: boolean;
	is_focused?: boolean;
	/** "checked", "unchecked", "selected", "expanded", "collapsed" — live only. */
	state?: string;
	/** Editable documents, live only: "plain" or `bold italic "…"`. Missing = the app doesn't report formatting. */
	format?: string;
	children?: UiaNode[];
	[key: string]: unknown;
}

/** The engine stores nodes as {id?, attributes: {...}, children}. */
export interface RawUiaNode {
	id?: string;
	attributes?: Record<string, unknown>;
	children?: RawUiaNode[];
	[key: string]: unknown;
}

// Reason: keep nodes that carry meaning; drop pure layout containers.
const INTERACTIVE_ROLES = new Set([
	"button", "edit", "text", "link", "hyperlink", "menuitem", "menu", "menubar",
	"tab", "tabitem", "listitem", "list", "combobox", "checkbox",
	"radiobutton", "slider", "progressbar", "treeitem", "tree",
	"toolbar", "statusbar", "titlebar", "document", "image", "splitbutton", "dataitem",
]);

/** Flatten {attributes: {...}, children} into top-level properties. */
export function flattenAttributes(raw: RawUiaNode): UiaNode {
	const { attributes, children, ...rest } = raw;
	const flat: UiaNode = { ...rest, ...(attributes ?? {}) };
	if (children && children.length > 0) {
		flat.children = children.map(flattenAttributes);
	}
	return flat;
}

/** Prune non-interactive/empty nodes to reduce token count. */
export function pruneTree(node: UiaNode): UiaNode | null {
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

/**
 * What a control holds, as an escaped string: `"\"3000\""`, `"a\nb"`.
 *
 * Reason: shown bare, a document holding `"3000"` read as `text: "3000"` and
 * the model couldn't tell its quote marks from ours; line breaks shown raw
 * (Notepad uses a lone \r) made a new line look like it never happened.
 * Both sent the agent to redo work that was right (plans/06, checkpoint 1).
 * Mirrors the engine's `diff::quoted`.
 */
export function quoted(s: string): string {
	return JSON.stringify(s.replace(/\r\n?/g, "\n"));
}

/**
 * One node as a line: `[Button] Save #e12 (disabled)`.
 *
 * Reason: the ref goes right after the name so the model reads it as part of
 * the element's identity, and `disabled` is spelled out — the old format
 * dropped it, which is how greyed-out buttons got clicked and reported as done.
 */
export function formatNodeLine(node: UiaNode): string {
	const role = node.role ?? "unknown";
	const name = node.name ?? "";

	const notes: string[] = [];
	if (node.value) notes.push(`value: ${quoted(node.value)}`);
	if (node.text && node.text !== name) notes.push(`text: ${quoted(node.text)}`);
	if (node.state) notes.push(node.state);
	if (node.format) notes.push(`format: ${node.format}`);
	if (node.enabled === false) notes.push("disabled");
	if (node.is_focused) notes.push("focused");

	const nameStr = name ? ` ${name}` : "";
	const refStr = node.id ? ` #${node.id}` : "";
	const notesStr = notes.length > 0 ? ` (${notes.join(", ")})` : "";
	return `[${role}]${nameStr}${refStr}${notesStr}`;
}

/** Depth cap so a pathological tree (VS Code ≈ 370k tokens) can't explode. */
export const MAX_TREE_DEPTH = 20;

/** Format a UIA tree as compact indented text, one node per line. */
export function formatTreeCompact(node: UiaNode, depth = 0, maxDepth = MAX_TREE_DEPTH): string {
	const lines: string[] = [`${"  ".repeat(depth)}${formatNodeLine(node)}`];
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
export function capTreeText(text: string, maxChars: number): string {
	if (text.length <= maxChars) return text;
	const slice = text.slice(0, maxChars);
	const lastNl = slice.lastIndexOf("\n");
	const cut = lastNl > maxChars / 2 ? slice.slice(0, lastNl) : slice;
	const omitted = text.slice(cut.length).split("\n").filter((l) => l.trim()).length;
	return `${cut}\n[...truncated — ${omitted} more elements omitted. This window is very large; ask about a specific window (windowFilter) or a narrower area.]`;
}

/** Raw engine tree → the text the model reads. */
export function renderTree(raw: RawUiaNode, maxChars: number): string {
	const flat = flattenAttributes(raw);
	const pruned = pruneTree(flat) ?? flat;
	return capTreeText(formatTreeCompact(pruned), maxChars);
}
