/**
 * Checks what the model is told after an action, and how trees with refs are
 * rendered. These are the two places a wrong word turns into a false "done".
 *
 * Run: npx tsx tests/test-action-format.ts
 */

import { formatActResult, changeLines, openMenuNote, targetName, toToolResult } from "../src/tools/action-format.js";
import { notDone, type ActResult } from "../src/tools/engine-client.js";
import { formatNodeLine, renderTree, type RawUiaNode } from "../src/tools/screen-utils.js";

let failures = 0;

function check(name: string, ok: boolean, detail = "") {
	if (!ok) failures++;
	console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
	if (!ok && detail) console.log(`      ${detail}`);
}

function result(over: Partial<ActResult>): ActResult {
	return {
		status: "ok",
		summary: "Delivered — the window changed (see below).",
		method: "invoke",
		foreground: false,
		target: "[Button] Equals #e37",
		window: "Calculator",
		changes: { added: [], removed: [], changed: [], omitted: 0 },
		tookMs: 400,
		...over,
	};
}

// ── The verdict comes first, on the first line ──────────────────
{
	const text = formatActResult("click e37", result({
		changes: { added: [], removed: [], changed: ['[Text] Display is 42 #e14: name "Display is 6" → "Display is 42"'], omitted: 0 },
	}));
	const first = text.split("\n")[0];
	check("ok: first line carries the verdict", first === "click e37 → OK", first);
	check("ok: says it ran in the background", text.includes("in the background"), text);
	check("ok: lists the change", text.includes('~ [Text] Display is 42 #e14'), text);
}

// ── A refusal can't be read as a success ────────────────────────
{
	const refused = result({
		status: "refused",
		summary: "That element is disabled (greyed out), so it was not touched. Nothing was done.",
		method: null,
		target: "[Button] Approve #e21 (disabled)",
	});
	const text = formatActResult("click e21", refused);
	check("refused: verdict says nothing was done", text.startsWith("click e21 → REFUSED — nothing was done"), text);
	// Reason: "How: …in the background" after a refusal reads as if it ran.
	check("refused: no 'How:' line (it was never delivered)", !text.includes("How:"), text);
	check("refused: no 'What changed' line", !text.includes("What changed"), text);
}

// ── Delivered but nothing changed is spelled out ────────────────
{
	const text = formatActResult("click e22", result({
		status: "no_change",
		summary: "Delivered, but nothing in the window changed.",
	}));
	check("no_change: verdict", text.startsWith("click e22 → NO CHANGE"), text);
	check("no_change: states that nothing changed", text.includes("What changed in the window: nothing."), text);
}

// ── Foreground use is never silent ──────────────────────────────
{
	const text = formatActResult('press_key Ctrl+S in "Notepad"', result({
		status: "sent",
		method: "keyboard",
		foreground: true,
		target: "key Ctrl+S",
	}));
	check("foreground: says the real keyboard was used", text.includes("real keyboard/mouse"), text);
	check("sent: flagged as unverified", text.includes("SENT (effect not verified)"), text);
}

// ── Engine down → failed, never a silent success ────────────────
{
	const down = notDone("The Routelio engine isn't reachable, so nothing was done.");
	check("engine down: status is failed", down.status === "failed");
	check("engine down: formatted as FAILED", formatActResult("click e1", down).startsWith("click e1 → FAILED"));
}

// ── Change list ordering and the omitted counter ────────────────
{
	const lines = changeLines(result({
		changes: { added: ["[Window] Save As #e40"], removed: ["[MenuItem] Save #e12"], changed: ["[Text] x #e1: a → b"], omitted: 7 },
	}));
	check("changes: changed first, then added, then removed", lines[0].startsWith("~ ") && lines[1].startsWith("+ ") && lines[2].startsWith("- "), lines.join(" | "));
	check("changes: omitted count is reported", lines[3].includes("7 more"), lines[3]);
}

// ── UI details for the action feed ──────────────────────────────
{
	check("targetName: pulls the name", targetName("[Button] Save As #e12 (disabled)") === "Save As");
	check("targetName: falls back to the role", targetName("[Edit] #e3") === "Edit");
	check("targetName: null-safe", targetName(null) === "");
	const tool = toToolResult("click e37", 'Click "Equals"', result({}));
	check("details: status and label reach the UI", tool.details.status === "ok" && tool.details.label === 'Click "Equals"');
	check("details: kind marks it as an action", tool.details.kind === "action");
}

// ── Tree rendering: refs, state, and DISABLED ───────────────────
{
	check(
		"node line: ref + disabled",
		formatNodeLine({ role: "Button", name: "Memory recall", id: "e18", enabled: false }) === "[Button] Memory recall #e18 (disabled)",
	);
	check(
		"node line: value and state",
		formatNodeLine({ role: "CheckBox", name: "Urgent", id: "e6", state: "checked" }) === "[CheckBox] Urgent #e6 (checked)",
	);
	check(
		"node line: a document says how its text looks",
		formatNodeLine({ role: "Document", name: "Text editor", id: "e14", text: "quotation : 3000", format: 'bold italic "quotation : 3000"' }) ===
			'[Document] Text editor #e14 (text: "quotation : 3000", format: bold italic "quotation : 3000")',
	);
	check(
		"node line: quote marks and line breaks in text are unambiguous",
		formatNodeLine({ role: "Document", name: "Text editor", id: "e3", text: '"3000"\rtotal : 5000\r' }) ===
			'[Document] Text editor #e3 (text: "\\"3000\\"\\ntotal : 5000\\n")',
	);
	check(
		"node line: stored trees have no ref",
		formatNodeLine({ role: "Button", name: "Save" }) === "[Button] Save",
	);

	// The engine's wire shape: {id, attributes, children}.
	const raw: RawUiaNode = {
		id: "e1",
		attributes: { role: "Window", name: "Form" },
		children: [
			{ id: "e2", attributes: { role: "Edit", name: "Customer name", value: "Yusuf" }, children: [] },
			{ id: "e3", attributes: { role: "Button", name: "Approve", enabled: false }, children: [] },
			// A bare layout pane with nothing in it must be pruned away.
			{ id: "e4", attributes: { role: "Pane" }, children: [] },
		],
	};
	const text = renderTree(raw, 10_000);
	check("tree: nested with refs", text.includes('  [Edit] Customer name #e2 (value: "Yusuf")'), text);
	check("tree: disabled is visible to the model", text.includes("[Button] Approve #e3 (disabled)"), text);
	check("tree: empty layout nodes are pruned", !text.includes("#e4"), text);
	check("tree: char cap adds a truncation marker", renderTree(raw, 30).includes("truncated"));
}

// ── A menu left open ──────────────────────────────────────────
{
	const opened = { changes: { added: ["[Menu] OptionsDropDown #e126", "[MenuItem] Round to whole numbers #e128"], removed: [], changed: [], omitted: 0 } };
	const note = openMenuNote(opened);
	check("menu: an opened menu is pointed out", note !== null && note.includes("OptionsDropDown"), String(note));
	const closed = { changes: { added: [], removed: ["[Menu] OptionsDropDown #e126"], changed: [], omitted: 0 } };
	check("menu: nothing said when a menu closed", openMenuNote(closed) === null);
}

console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
