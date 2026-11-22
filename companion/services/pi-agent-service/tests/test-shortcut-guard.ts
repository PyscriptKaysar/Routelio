/**
 * Checks the "where did this shortcut come from?" guard.
 *
 * Run: npx tsx tests/test-shortcut-guard.ts
 */

import { clearSources, noteObserved, noteRequest } from "../src/tools/provenance.js";
import { canonicalShortcut, shortcutsIn, unsourcedShortcut } from "../src/tools/shortcut-guard.js";

let failures = 0;
function check(name: string, ok: boolean, detail = "") {
	if (!ok) failures++;
	console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
	if (!ok && detail) console.log(`      ${detail}`);
}

// ── Reading shortcuts ───────────────────────────────────────────
check("order and case don't matter", canonicalShortcut("Shift+Ctrl+W") === "ctrl+shift+w");
check("aliases are understood", canonicalShortcut("Control+S") === "ctrl+s");
check("a plain key is not a shortcut", canonicalShortcut("Enter") === null);
check("Shift+key is not checked", canonicalShortcut("Shift+Tab") === null);
check("Alt+key is a shortcut", canonicalShortcut("Alt+F4") === "alt+f4");
check(
	"shortcuts are found in text",
	JSON.stringify(shortcutsIn("Close tab Ctrl+W · Save as Ctrl + Shift + S")) === JSON.stringify(["ctrl+w", "ctrl+shift+s"]),
	JSON.stringify(shortcutsIn("Close tab Ctrl+W · Save as Ctrl + Shift + S")),
);

// ── The guard ───────────────────────────────────────────────────
clearSources();
noteRequest("In Notepad, is word wrap on? If it is, turn it off.");
check("the founder's case: a guessed Ctrl+Shift+W is refused", unsourcedShortcut("Ctrl+Shift+W") === "ctrl+shift+w");
check("Alt+F4 out of nowhere is refused", unsourcedShortcut("Alt+F4") === "alt+f4");
check("plain keys are never refused", unsourcedShortcut("Down") === null && unsourcedShortcut("Enter") === null);
check("select-all, copy, undo and find are always allowed", ["Ctrl+A", "Ctrl+C", "Ctrl+Z", "Ctrl+F"].every((k) => unsourcedShortcut(k) === null));

noteObserved("[MenuItem] Save as #e40 (Ctrl+Shift+S)");
check("a shortcut a window showed is allowed", unsourcedShortcut("ctrl+shift+s") === null);

noteRequest("press ctrl+s to save it");
check("a shortcut the user gave is allowed", unsourcedShortcut("Ctrl+S") === null);

clearSources();
check("a new conversation forgets them", unsourcedShortcut("Ctrl+S") === "ctrl+s");

console.log(failures === 0 ? "\nAll shortcut checks passed." : `\n${failures} shortcut check(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
