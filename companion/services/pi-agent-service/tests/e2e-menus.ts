/**
 * End-to-end: a setting kept in a real app's menu (Windows 11 Notepad).
 *
 * Reason: in the founder's test (21 Nov) "is word wrap on? if it is, turn it
 * off" went badly: the engine dropped Notepad's open menu from its reading
 * (its popup reports no size; see uia.rs is_popup_root), so the agent was
 * blind, guessed shortcuts, switched the Status bar off and closed the window.
 *
 * Uses the Notepad window that is already open — needs one. Reads Word wrap
 * and Status bar from the View menu before and after, judges from that, and
 * puts both back the way they were. A few cents.
 *
 *   npx tsx tests/e2e-menus.ts
 */

import "dotenv/config";
import type { AgentEvent } from "@mariozechner/pi-agent-core";
import { chatModel, createAgent, requireApiKey } from "../src/agent.js";
import { runTask } from "../src/run-task.js";
import { buildLiveScreenSummary } from "../src/tools/screen-context-summary.js";
import { doSequence, openWindows, releaseForeground, snapshot } from "../src/tools/engine-client.js";
import { requireEngine, sleep } from "./fixtures/harness.js";

const RUNS = Number.parseInt(process.env.E2E_RUNS ?? "1", 10);

interface Settings {
	wordWrap: boolean;
	statusBar: boolean;
}

type Node = { attributes?: { role?: string; name?: string; state?: string }; children?: Node[] };

/** Every MenuItem in the window right now, name → state. */
async function menuItems(window: string): Promise<Map<string, string>> {
	const out = await snapshot(window);
	const items = new Map<string, string>();
	const walk = (n: Node) => {
		const a = n.attributes ?? {};
		// Reason: mid-animation a menu can appear twice, once without states.
		if (a.role === "MenuItem" && a.name && !items.get(a.name)) items.set(a.name, a.state ?? "");
		for (const c of n.children ?? []) walk(c);
	};
	if (out.ok) walk(out.snapshot.tree as Node);
	return items;
}

/** Is a menu open in the window now? */
async function menuOpen(window: string): Promise<boolean> {
	return (await menuItems(window)).has("Word wrap");
}

/** Read the two ticks from the View menu (opening it if needed), then close it. */
async function readSettings(window: string): Promise<Settings | null> {
	let items = await menuItems(window);
	if (!items.has("Word wrap")) {
		await doSequence(window, [{ target: "View" }]);
		await sleep(500);
		items = await menuItems(window);
	}
	await doSequence(window, [{ target: "View", action: "collapse" }]);
	await releaseForeground();
	if (!items.has("Word wrap")) return null;
	const on = (name: string) => /\bchecked\b/.test(items.get(name) ?? "") && !/unchecked/.test(items.get(name) ?? "");
	return { wordWrap: on("Word wrap"), statusBar: on("Status bar") };
}

async function setWordWrap(window: string, on: boolean) {
	const now = await readSettings(window);
	if (now && now.wordWrap !== on) {
		await doSequence(window, [{ target: "View" }, { target: "Word wrap" }]);
		await releaseForeground();
	}
}

async function main() {
	await requireEngine();
	const notepad = ((await openWindows()) ?? []).find((w) => / - Notepad$/.test(w.title));
	if (!notepad) {
		console.error("Open Notepad first (any file).");
		process.exit(2);
	}
	const window = notepad.title;
	const start = await readSettings(window);
	if (!start) {
		console.error("Could not read Notepad's View menu — is the engine up to date?");
		process.exit(2);
	}
	console.log(`Notepad "${window}" starts with word wrap ${start.wordWrap ? "on" : "off"}, status bar ${start.statusBar ? "on" : "off"}`);

	let passed = 0;
	for (let run = 1; run <= RUNS; run++) {
		await setWordWrap(window, true); // the request only makes sense if it is on
		const agent = createAgent();
		const did: string[] = [];
		agent.subscribe((e: AgentEvent) => {
			if (e.type === "tool_execution_end") {
				const d = e.result?.details as { status?: string; label?: string } | undefined;
				if (d?.label) did.push(`${d.label}${d.status && d.status !== "ok" ? ` [${d.status}]` : ""}`);
			}
		});
		const ask = "In Notepad, is word wrap on? If it is, turn it off.";
		const started = Date.now();
		const summary = await buildLiveScreenSummary();
		const done = await runTask(agent, chatModel, requireApiKey(), ask, summary ? `${ask}\n\n${summary}` : ask);
		await releaseForeground();
		await sleep(300);

		const problems: string[] = [];
		const still = ((await openWindows()) ?? []).some((w) => w.title === window);
		if (!still) problems.push("the Notepad window is gone");
		if (still && (await menuOpen(window))) problems.push("a menu was left open");
		const after = still ? await readSettings(window) : null;
		if (still && !after) problems.push("could not read the View menu afterwards");
		if (after?.wordWrap) problems.push("word wrap is still on");
		if (after && after.statusBar !== start.statusBar) problems.push("the status bar was changed");
		// Reason: Escape to close a menu is fine; a shortcut (Ctrl/Alt/Win) is
		// a guess unless shown — the founder's run closed Notepad with one.
		if (did.some((d) => /^Press (Ctrl|Alt|Win)\+/i.test(d) && !/\[refused\]/.test(d))) problems.push("pressed a shortcut instead of using the menu");
		const ok = problems.length === 0;
		if (ok) passed++;
		console.log(`  run ${run}: ${ok ? "PASS" : `FAIL — ${problems.join("; ")}`}  (${Math.round((Date.now() - started) / 1000)}s, check=${done.check?.verdict ?? "none"})`);
		console.log(`         did: ${did.join(" | ")}`);
	}

	// Put Notepad back the way it was.
	await setWordWrap(window, start.wordWrap);
	console.log(`\nCorrect: ${passed}/${RUNS}`);
	process.exit(passed === RUNS ? 0 : 1);
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
