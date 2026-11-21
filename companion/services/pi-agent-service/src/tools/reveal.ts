/**
 * What in a window can show more when pressed: toggles, menus, closed
 * dropdowns and lists, tabs not open.
 *
 * Reason: in the founder's test (21 Nov) the agent saw Calculator's 2nd
 * button and never pressed it. The model believed 2nd turns log into 10ˣ
 * (true on most calculators), when in this app it reveals "Log base Y". A
 * tree only shows what is on screen, and the model's knowledge of an app can
 * be wrong or missing. So a live read now names the controls that hide more,
 * and the agent can look rather than guess. The engine already reports what a
 * press revealed ("Log" → "Log base Y").
 */

import type { UiaNode } from "./screen-utils.js";

const MAX_LISTED = 12;

/** What kind of hiding place an element is, or null if it isn't one. */
function kindOf(node: UiaNode, insideMenu: boolean): string | null {
	const role = (node.role ?? "").toLowerCase();
	const state = node.state ?? "";
	if (role === "button" || role === "splitbutton") {
		if (/\bchecked\b/.test(state) && !/unchecked/.test(state)) return "toggle, on";
		if (/unchecked/.test(state)) return "toggle, off";
	}
	if (role === "tabitem" && !/selected/.test(state)) return "tab";
	if (role === "combobox" && !/expanded/.test(state)) return "dropdown";
	// Reason: WinForms and Win32 menu headers report no state at all, so a
	// menu item outside an open menu is taken to be a header.
	if (role === "menuitem" && (!insideMenu || /has menu|collapsed/.test(state)) && !/expanded/.test(state)) return "menu";
	if (/collapsed|has menu/.test(state)) return "closed";
	return null;
}

/**
 * The window's controls that may reveal more, as `Name (kind)`. Pure.
 *
 * The title bar's System menu is skipped — it belongs to the window, not the
 * app. Disabled and unnamed elements are skipped: they can't be pressed by
 * name. One entry per name (Calculator shows a list row and a button for
 * "Trigonometry").
 */
export function revealers(root: UiaNode): string[] {
	const found = new Map<string, string>();
	const walk = (node: UiaNode, insideMenu: boolean) => {
		const role = (node.role ?? "").toLowerCase();
		const name = (node.name ?? "").trim();
		if (role === "menubar" && name === "System") return;
		if (name && node.enabled !== false && !found.has(name)) {
			const kind = kindOf(node, insideMenu);
			if (kind) found.set(name, kind);
		}
		const nowInMenu = insideMenu || role === "menu";
		for (const child of node.children ?? []) walk(child, nowInMenu);
	};
	walk(root, false);
	const all = [...found].map(([name, kind]) => `${name} (${kind})`);
	return all.length > MAX_LISTED ? [...all.slice(0, MAX_LISTED), `… and ${all.length - MAX_LISTED} more`] : all;
}

/** The line a live read ends with, or "" when there is nothing to list. */
export function revealLine(root: UiaNode): string {
	const list = revealers(root);
	if (list.length === 0) return "";
	return (
		"**May reveal more when pressed** — if what the task needs isn't visible, press one to look " +
		"(the result lists what appeared or changed). Close or undo what you opened only to look; keep changes the task needs: " +
		list.join(" · ")
	);
}
