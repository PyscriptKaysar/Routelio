/**
 * Shared screen utilities — UIA tree reading, pruning, and formatting
 *
 * Reason: Extracted from screen.ts so action tools (click, type, press_key)
 * can read the UIA tree for post-action confirmation without duplicating code.
 */

import Database from "better-sqlite3";
import { getDbPath } from "./db-path.js";

// ────────────────────────────────────────────────────────────
// UIA node types
// ────────────────────────────────────────────────────────────

export interface UiaNode {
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

interface RawUiaNode {
    attributes?: Record<string, unknown>;
    children?: RawUiaNode[];
    [key: string]: unknown;
}

// ────────────────────────────────────────────────────────────
// Tree manipulation
// ────────────────────────────────────────────────────────────

const INTERACTIVE_ROLES = new Set([
    "button", "edit", "text", "link", "menuitem", "menu", "menubar",
    "tab", "tabitem", "listitem", "list", "combobox", "checkbox",
    "radiobutton", "slider", "progressbar", "treeitem", "tree",
    "toolbar", "statusbar", "titlebar", "document", "image",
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

/** Format a UIA node as compact indented text. */
export function formatTreeCompact(node: UiaNode, depth = 0): string {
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

    if (node.children) {
        for (const child of node.children) {
            lines.push(formatTreeCompact(child, depth + 1));
        }
    }

    return lines.join("\n");
}

// ────────────────────────────────────────────────────────────
// Targeted confirmation — search the UIA tree around a point
// ────────────────────────────────────────────────────────────

/**
 * Find a node in the tree that matches a selector-like search (by name or role).
 * Returns the matching node and its parent's children (siblings) for context.
 */
function findNodeNeighborhood(
    node: UiaNode,
    matchFn: (n: UiaNode) => boolean,
    parent: UiaNode | null = null,
): { match: UiaNode; parent: UiaNode | null } | null {
    if (matchFn(node)) {
        return { match: node, parent };
    }
    if (node.children) {
        for (const child of node.children) {
            const result = findNodeNeighborhood(child, matchFn, node);
            if (result) return result;
        }
    }
    return null;
}

/**
 * Build a compact confirmation string from the UIA tree, targeted around
 * the element that was acted upon.
 *
 * @param windowFilter - Window name to scope to (from action's windowName param)
 * @param elementName  - Name of the element acted on (from the selector, e.g. "Five")
 * @param maxLines     - Max lines to return (default 15)
 */
export function getTargetedConfirmation(
    windowFilter?: string,
    elementName?: string,
    maxLines = 15,
): string | null {
    let db: InstanceType<typeof Database> | null = null;
    try {
        db = new Database(getDbPath(), { readonly: true, fileMustExist: true });

        // Query latest UIA tree, optionally filtered by window
        let query = `SELECT tree_json, window_name FROM uia_trees`;
        const params: any[] = [];

        if (windowFilter) {
            query += ` WHERE window_name LIKE ?`;
            params.push(`%${windowFilter}%`);
        }

        query += ` ORDER BY timestamp DESC LIMIT 1`;

        const row = db.prepare(query).get(...params) as
            | { tree_json: string; window_name: string }
            | undefined;

        if (!row) return null;

        const rawTree = JSON.parse(row.tree_json);
        const flatTree = flattenAttributes(rawTree);
        const prunedTree = pruneTree(flatTree) ?? flatTree;

        // If we have an element name, find its neighborhood
        if (elementName) {
            const nameLower = elementName.toLowerCase();
            const found = findNodeNeighborhood(prunedTree, (n) =>
                (n.name?.toLowerCase().includes(nameLower)) ?? false,
            );

            if (found?.parent) {
                // Return the parent subtree (siblings + context)
                const parentText = formatTreeCompact(found.parent);
                const lines = parentText.split("\n");
                if (lines.length <= maxLines) {
                    return `Window: ${row.window_name}\n${parentText}`;
                }
                // Truncate if parent subtree is too large
                return `Window: ${row.window_name}\n${lines.slice(0, maxLines).join("\n")}\n  ...`;
            }
        }

        // Fallback: return top-level of the pruned tree, truncated
        const fullText = formatTreeCompact(prunedTree);
        const lines = fullText.split("\n");
        if (lines.length <= maxLines) {
            return `Window: ${row.window_name}\n${fullText}`;
        }
        return `Window: ${row.window_name}\n${lines.slice(0, maxLines).join("\n")}\n  ...`;
    } catch {
        // DB not available — skip confirmation silently
        return null;
    } finally {
        db?.close();
    }
}

/**
 * Extract element name from a Terminator selector string.
 * e.g. "name:Five && role:Button" → "Five"
 *      "name:File" → "File"
 *      "role:Button" → null (no name part)
 */
export function extractNameFromSelector(selector: string): string | null {
    const match = selector.match(/name:([^\s&|]+(?:\s+[^\s&|]+)*)/i);
    return match ? match[1].trim() : null;
}
