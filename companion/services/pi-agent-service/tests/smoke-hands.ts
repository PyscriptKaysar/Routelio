/**
 * Smoke test for the engine's hands — real windows, real UIA.
 *
 * Drives a WinForms fixture that sits BEHIND a second window, and checks every
 * step two ways:
 *   1. the engine's verdict (ok / no_change / refused …), and
 *   2. a fresh read of the window's accessibility tree — never the return
 *      value alone. A hand that says "ok" while the tree disagrees fails.
 * It also asserts the foreground window and the cursor never move: that is
 * the claim "works in the background" made checkable.
 *
 * Needs the engine running on 3041 (Watch on in the app, or run
 * `routelio-engine.exe` from companion/services/routelio-engine/target/debug).
 *
 * Run: npx tsx tests/smoke-hands.ts
 */

import { act, sendKeys, type ActResult, type ActStatus } from "../src/tools/engine-client.js";
import {
	BYSTANDER,
	TARGET,
	desktop,
	find,
	makeChecker,
	openFixture,
	read,
	requireEngine,
	sleep,
	statusLine,
} from "./fixtures/harness.js";

const { check, finish } = makeChecker();

// Reason: "it ran in the background" has to be asserted, not assumed — every
// ref-based action below goes through here so one foreground use is caught.
const foregroundSteps: string[] = [];
async function doAct(...args: Parameters<typeof act>): Promise<ActResult> {
	const result = await act(...args);
	if (result.foreground) foregroundSteps.push(`${args[1]} ${args[0]} (${result.method})`);
	return result;
}

function expectStatus(step: string, result: ActResult, want: ActStatus) {
	check(`${step}: verdict is ${want}`, result.status === want, `got ${result.status} — ${result.summary}`);
}

async function main() {
	await requireEngine();
	const fixture = await openFixture();

	try {
		const start = await desktop();
		check("setup: the bystander is in front, the target is behind it", start.foregroundTitle === BYSTANDER, `foreground is "${start.foregroundTitle}"`);

		let nodes = await read();

		// ── set a field's value, verified by reading it back ───────
		let r = await doAct(find(nodes, "Edit", "Customer name").ref, "set_text", { text: "Yusuf Steel", replace: true });
		expectStatus("type into field", r, "ok");
		nodes = await read();
		check("type into field: the tree shows the text", find(nodes, "Edit", "Customer name").attrs.value === "Yusuf Steel");

		// ── toggle a checkbox ──────────────────────────────────────
		r = await doAct(find(nodes, "CheckBox", "Urgent").ref, "click");
		expectStatus("tick checkbox", r, "ok");
		nodes = await read();
		check("tick checkbox: the tree shows it checked", find(nodes, "CheckBox", "Urgent").attrs.state === "checked");

		// ── select a list row (must select, not open) ──────────────
		r = await doAct(find(nodes, "ListItem", "Rebar 16mm").ref, "click");
		expectStatus("select list row", r, "ok");
		nodes = await read();
		check("select list row: the tree shows it selected", find(nodes, "ListItem", "Rebar 16mm").attrs.state === "selected");

		// ── choose a dropdown value ────────────────────────────────
		r = await doAct(find(nodes, "ComboBox", "Category").ref, "set_text", { text: "Cement", replace: true });
		expectStatus("set dropdown", r, "ok");
		nodes = await read();
		check("set dropdown: the tree shows Cement", find(nodes, "ComboBox", "Category").attrs.value === "Cement");

		// ── press a button whose effect is visible ─────────────────
		r = await doAct(find(nodes, "Button", "Submit").ref, "click");
		expectStatus("press Submit", r, "ok");
		nodes = await read();
		check(
			"press Submit: the status line reflects every earlier step",
			statusLine(nodes) === "Status: submitted 'Yusuf Steel' / Cement / urgent",
			statusLine(nodes),
		);

		// ── a greyed-out button is refused, and truly not clicked ──
		const approve = find(nodes, "Button", "Approve");
		check("disabled button: the tree marks it disabled", approve.attrs.enabled === false);
		r = await doAct(approve.ref, "click");
		expectStatus("disabled button", r, "refused");
		nodes = await read();
		check("disabled button: its handler never ran", !statusLine(nodes).includes("approved"), statusLine(nodes));

		// ── an enabled button that does nothing is NOT reported ok ─
		r = await doAct(find(nodes, "Button", "Does nothing").ref, "click");
		expectStatus("button with no effect", r, "no_change");
		check("button with no effect: the change list is empty", r.changes.changed.length + r.changes.added.length + r.changes.removed.length === 0);

		// ── a read-only field is refused and left alone ────────────
		r = await doAct(find(nodes, "Edit", "Invoice id").ref, "set_text", { text: "HACKED", replace: true });
		expectStatus("read-only field", r, "refused");
		nodes = await read();
		check("read-only field: value untouched", find(nodes, "Edit", "Invoice id").attrs.value === "INV-0001");

		// ── a button that opens a modal dialog (blocks a plain Invoke) ─
		r = await doAct(find(nodes, "Button", "Open dialog").ref, "click");
		expectStatus("open modal dialog", r, "ok");
		check(
			"open modal dialog: the dialog's OK button is in the change list, with a ref",
			r.changes.added.some((l) => /^\[Button\] OK #e\d+/.test(l)),
			r.changes.added.join(" | "),
		);
		nodes = await read();
		r = await doAct(find(nodes, "Button", "OK").ref, "click");
		expectStatus("answer the dialog", r, "ok");
		nodes = await read();
		check("answer the dialog: it closed and the app carried on", statusLine(nodes) === "Status: dialog closed", statusLine(nodes));

		// ── a ref that doesn't exist ───────────────────────────────
		r = await doAct("e999999", "click");
		expectStatus("unknown ref", r, "refused");

		// ── none of the above touched the user's desktop ───────────
		const after = await desktop();
		check("background: the foreground window never changed", after.foregroundTitle === BYSTANDER, `foreground is "${after.foregroundTitle}"`);
		check("background: the cursor never moved", after.cursor[0] === start.cursor[0] && after.cursor[1] === start.cursor[1], `${start.cursor} → ${after.cursor}`);
		check("background: no action reported using the foreground", foregroundSteps.length === 0, foregroundSteps.join(", "));

		// ── the keyboard tier borrows the foreground and returns it ─
		r = await sendKeys(TARGET, { keys: "Tab" });
		check("press a key: delivered", r.status === "ok" || r.status === "sent", `${r.status} — ${r.summary}`);
		check("press a key: reported as foreground use", r.foreground === true);
		await sleep(300);
		const returned = await desktop();
		check("press a key: the foreground was handed back", returned.foregroundTitle === BYSTANDER, `foreground is "${returned.foregroundTitle}"`);

		r = await sendKeys(TARGET, { keys: "Ctrl+Banana" });
		expectStatus("nonsense key", r, "failed");
	} finally {
		fixture.close();
	}
	finish();
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
