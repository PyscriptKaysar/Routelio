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

import { execSync } from "node:child_process";
import { act, doSequence, sendKeys, snapshot, type ActResult, type ActStatus } from "../src/tools/engine-client.js";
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

/** Minimise a window the way the user would (SW_MINIMIZE). The agent has no way to do this. */
function minimise(hwnd: number): void {
	const ps =
		"Add-Type 'using System;using System.Runtime.InteropServices;" +
		'public class W{[DllImport(\\"user32.dll\\")]public static extern bool ShowWindow(IntPtr h,int c);}\'; ' +
		`[void][W]::ShowWindow([IntPtr]${hwnd}, 6)`;
	execSync(`powershell -NoProfile -Command "${ps}"`, { stdio: "ignore" });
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

		// ── sequences, by name (what the agent uses) ───────────────
		let seq = await doSequence(TARGET, [
			{ target: "Reset" },
			{ target: "Customer name", action: "set_text", text: "Acme", replace: true },
			{ target: "Urgent" },
			{ target: "Submit" },
		]);
		check("sequence by name: all four steps ran", seq.status === "ok" && seq.steps.length === 4, `${seq.status} — ${seq.summary}`);
		check("sequence by name: each step names the element it really acted on", seq.steps[2]?.target?.startsWith("[CheckBox] Urgent") === true, String(seq.steps[2]?.target));
		nodes = await read();
		check("sequence by name: the tree shows the whole sequence landed", statusLine(nodes) === "Status: submitted 'Acme' / Steel / urgent", statusLine(nodes));
		if (seq.foreground) foregroundSteps.push("sequence by name");

		seq = await doSequence(TARGET, [{ target: "Reset" }, { target: "Approve" }, { target: "Submit" }]);
		check("sequence: stops at a disabled element", seq.status === "refused" && seq.steps.length === 2, `${seq.status}, ${seq.steps.length} steps`);
		check("sequence: says what ran and what was not attempted", /1 step before it WAS carried out/.test(seq.summary) && /remaining 1 step/.test(seq.summary), seq.summary);
		nodes = await read();
		check("sequence: the step after the stop never ran", statusLine(nodes) === "Status: idle", statusLine(nodes));

		seq = await doSequence(TARGET, [{ target: "Category" }]);
		check("sequence: a name shared by a label and a dropdown picks the operable one", seq.steps[0]?.target?.startsWith("[ComboBox]") === true, String(seq.steps[0]?.target));
		await doSequence(TARGET, [{ target: "Category" }]); // close the dropdown again

		seq = await doSequence(TARGET, [{ target: "Frobnicate" }]);
		check("sequence: an unknown name is refused, nothing done", seq.status === "refused" && /no element named/.test(seq.steps[0]?.summary ?? ""), seq.steps[0]?.summary);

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

		// ── a minimised window is restored WITHOUT focus, then works ─
		// Reason: the founder's "stuck on old refs" and "keypress refused"
		// both traced to a minimised app (docs/fable-run.md, feedback 1).
		const look = await snapshot(TARGET);
		if (look.ok) {
			minimise(look.snapshot.hwnd);
			await sleep(800);
			seq = await doSequence(TARGET, [{ target: "Reset" }, { target: "Urgent" }]);
			check("minimised: a sequence still runs", seq.status === "ok", `${seq.status} — ${seq.summary}`);
			const after = await desktop();
			check("minimised: restoring it did not take the foreground", after.foregroundTitle === BYSTANDER, `foreground is "${after.foregroundTitle}"`);
			nodes = await read();
			check("minimised: the tree shows the change", find(nodes, "CheckBox", "Urgent").attrs.state === "checked");
		} else {
			check("minimised: could read the window first", false, look.error);
		}
	} finally {
		fixture.close();
	}
	finish();
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
