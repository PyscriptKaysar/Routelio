/**
 * "Where did this shortcut come from?" — refuse guessed keyboard shortcuts.
 *
 * Reason: in the founder's test (21 Nov) the agent couldn't see Notepad's
 * View menu, so it guessed keys. Ctrl+Shift+W closed the window, with an
 * unsaved file in it, and a blind Down + Enter switched off the Status bar.
 * A shortcut does whatever that app decided it does; a wrong guess can close,
 * delete or send. So, like numbers (provenance.ts), a shortcut with Ctrl, Alt
 * or Win must come from somewhere real: the user's request, or a window that
 * showed it (menus usually print their shortcuts). A few that can only
 * select, copy, undo or find are always allowed.
 *
 * Plain keys (Enter, Escape, Tab, arrows, letters) and Shift+key are not
 * checked: they act on what is already focused, the way typing does.
 */

import { sourceTexts } from "./provenance.js";

const SAFE = new Set(["ctrl+a", "ctrl+c", "ctrl+z", "ctrl+y", "ctrl+f", "ctrl+home", "ctrl+end"]);
const ORDER = ["ctrl", "alt", "shift", "win"];
const ALIASES: Record<string, string> = { control: "ctrl", windows: "win", meta: "win", cmd: "win", option: "alt" };

/**
 * "Shift + Ctrl + w" → "ctrl+shift+w". Null for anything that isn't a
 * shortcut with Ctrl, Alt or Win. Pure.
 */
export function canonicalShortcut(key: string): string | null {
	const parts = key
		.toLowerCase()
		.split("+")
		.map((p) => p.trim())
		.filter(Boolean)
		.map((p) => ALIASES[p] ?? p);
	if (parts.length < 2) return null;
	const mods = parts.filter((p) => ORDER.includes(p));
	const rest = parts.filter((p) => !ORDER.includes(p));
	if (rest.length !== 1 || !mods.some((m) => m !== "shift")) return null;
	const sorted = [...new Set(mods)].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));
	return [...sorted, rest[0]].join("+");
}

/** Every shortcut written in a text ("Close tab Ctrl+W", "press ctrl + shift + s"). Pure. */
export function shortcutsIn(text: string): string[] {
	const found = text.match(/\b(?:(?:ctrl|control|alt|shift|win|windows)\s*\+\s*)+[a-z0-9]+\b/gi) ?? [];
	return found.map(canonicalShortcut).filter((s): s is string => s !== null);
}

/**
 * The shortcut, canonical, if it needs a source and has none — else null.
 * `extraSources` is for tests.
 */
export function unsourcedShortcut(key: string, extraSources: readonly string[] = []): string | null {
	const wanted = canonicalShortcut(key);
	if (!wanted || SAFE.has(wanted)) return null;
	const pool = [...sourceTexts(), ...extraSources];
	return pool.some((s) => shortcutsIn(s).includes(wanted)) ? null : wanted;
}

export function unsourcedShortcutMessage(key: string): string {
	return (
		`Not done: "${key}" was not pressed. Neither the user nor any window has shown that shortcut, and a guessed ` +
		"shortcut can do something else entirely (in Notepad, Ctrl+Shift+W closes the window). Use the app's own " +
		"controls by name instead — open its menu with click_element and pick the item — or use a shortcut the " +
		"user gave or a menu displays."
	);
}
