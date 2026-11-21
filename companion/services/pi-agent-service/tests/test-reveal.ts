/**
 * Checks which controls a live read lists as "may reveal more".
 *
 * Run: npx tsx tests/test-reveal.ts
 */

import { revealLine, revealers } from "../src/tools/reveal.js";
import type { UiaNode } from "../src/tools/screen-utils.js";

let failures = 0;
function check(name: string, ok: boolean, detail = "") {
	if (!ok) failures++;
	console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
	if (!ok && detail) console.log(`      ${detail}`);
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const n = (role: string, name: string, extra: Partial<UiaNode> = {}, children: UiaNode[] = []): UiaNode => ({
	role,
	name,
	...extra,
	...(children.length ? { children } : {}),
});

// ── Calculator, as the engine reads it ──────────────────────────
const calculator = n("Window", "Calculator", {}, [
	n("ListItem", "Trigonometry", {}, [n("Button", "Trigonometry", { state: "unchecked" })]),
	n("Button", "Inverse function", { state: "unchecked" }),
	n("Button", "Log"),
	n("Button", "Degrees toggle"),
	n("Button", "Open memory flyout", { enabled: false, state: "collapsed" }),
	n("MenuBar", "System", {}, [n("MenuItem", "System", { state: "collapsed" })]),
]);
const calc = revealers(calculator);
check("toggles are listed with their state", same(calc, ["Trigonometry (toggle, off)", "Inverse function (toggle, off)"]), JSON.stringify(calc));
check("a pressed toggle reads on", same(revealers(n("Button", "Bold", { state: "checked" })), ["Bold (toggle, on)"]));
check("plain buttons are not listed", !calc.some((l) => l.startsWith("Log")));
check("disabled controls are not listed", !calc.some((l) => l.startsWith("Open memory flyout")));
check("the title bar's System menu is not listed", !calc.some((l) => l.startsWith("System")));

// ── A WinForms menu: headers report no state ────────────────────
const closedMenu = n("Window", "Price Form", {}, [n("MenuBar", "", {}, [n("MenuItem", "Options")]), n("Button", "Save")]);
check("a menu header is listed even with no state", same(revealers(closedMenu), ["Options (menu)"]), JSON.stringify(revealers(closedMenu)));
const openMenu = n("Window", "Price Form", {}, [
	n("MenuBar", "", {}, [n("MenuItem", "Options")]),
	n("Menu", "OptionsDropDown", {}, [n("MenuItem", "Round to whole numbers", { state: "checked" }), n("MenuItem", "More", { state: "has menu" })]),
]);
const open = revealers(openMenu);
check("items inside an open menu are not headers", !open.some((l) => l.startsWith("Round")), JSON.stringify(open));
check("a submenu inside an open menu is listed", open.includes("More (menu)"), JSON.stringify(open));

// ── Tabs, dropdowns, tree branches ──────────────────────────────
const settings = n("Window", "Settings", {}, [
	n("TabItem", "General", { state: "selected" }),
	n("TabItem", "Advanced"),
	n("ComboBox", "Units", { state: "collapsed" }),
	n("ComboBox", "Theme", { state: "expanded" }),
	n("TreeItem", "Archive", { state: "collapsed" }),
]);
check(
	"the open tab and open dropdown are not listed; the rest are",
	same(revealers(settings), ["Advanced (tab)", "Units (dropdown)", "Archive (closed)"]),
	JSON.stringify(revealers(settings)),
);

// ── Size and wording ────────────────────────────────────────────
const many = n("Window", "Big", {}, Array.from({ length: 20 }, (_, i) => n("TabItem", `Tab ${i}`)));
const capped = revealers(many);
check("a long list is capped", capped.length === 13 && capped[12] === "… and 8 more", JSON.stringify(capped.slice(-2)));
check("no line when nothing can reveal more", revealLine(n("Window", "Plain", {}, [n("Button", "OK")])) === "");
check("the line names the controls", revealLine(closedMenu).includes("Options (menu)"));

console.log(failures === 0 ? "\nAll reveal checks passed." : `\n${failures} reveal check(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
