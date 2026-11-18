/**
 * Shared pieces for tests that drive the WinForms fixture through the engine.
 *
 * The rule these helpers exist to enforce: a test never trusts a tool's return
 * value on its own. `read()` re-walks the real window, and the assertions are
 * made against that tree.
 */

import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { snapshot } from "../../src/tools/engine-client.js";
import type { RawUiaNode } from "../../src/tools/screen-utils.js";

export const ENGINE = process.env.ROUTELIO_ENGINE_URL ?? "http://127.0.0.1:3041";
export const TARGET = "Routelio Test Form";
export const BYSTANDER = "Routelio Bystander";
const FIXTURE = path.join(path.dirname(fileURLToPath(import.meta.url)), "test-form.ps1");

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** PASS/FAIL printer with a running failure count. */
export function makeChecker() {
	let failures = 0;
	return {
		check(name: string, ok: boolean, detail = "") {
			if (!ok) failures++;
			console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
			if (!ok && detail) console.log(`      ${detail}`);
		},
		finish(): never {
			console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) failed.`);
			process.exit(failures === 0 ? 0 : 1);
		},
	};
}

export interface Desktop {
	foregroundTitle: string;
	cursor: [number, number];
}

/** Which window the user has in front, and where their cursor is. */
export async function desktop(): Promise<Desktop> {
	return (await (await fetch(`${ENGINE}/desktop`)).json()) as Desktop;
}

export async function requireEngine(): Promise<void> {
	try {
		await desktop();
	} catch {
		console.error(
			"The engine isn't reachable on 3041. Start it (Watch on in the app, or run\n" +
				"companion/services/routelio-engine/target/debug/routelio-engine.exe) and retry.",
		);
		process.exit(2);
	}
}

function launch(title: string, x: number): ChildProcess {
	// Reason: `-WindowStyle Hidden`, not spawn's `windowsHide` — the latter
	// starts the process with SW_HIDE, and a WinForms app's first window
	// inherits it: the form would exist but never be shown.
	return spawn(
		"powershell",
		["-NoProfile", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-File", FIXTURE, "-Title", title, "-X", String(x)],
		{ stdio: "ignore" },
	);
}

/**
 * Open the target form, then a second "bystander" window on top of it.
 *
 * Reason: launched second, the bystander takes the foreground and the target
 * is left behind it — which is exactly the situation "works in the
 * background" has to be tested in.
 */
export async function openFixture(): Promise<{ close: () => void }> {
	const target = launch(TARGET, 60);
	await sleep(2500);
	const bystander = launch(BYSTANDER, 560);
	await sleep(2500);
	return {
		close() {
			target.kill();
			bystander.kill();
		},
	};
}

export type Attrs = { role?: string; name?: string; value?: string; state?: string; enabled?: boolean };
export interface Found {
	ref: string;
	attrs: Attrs;
}

/** Walk a window right now and return every node, flattened. */
export async function read(window = TARGET): Promise<Found[]> {
	const out = await snapshot(window);
	if (!out.ok) throw new Error(`could not read "${window}": ${out.error}`);
	const all: Found[] = [];
	const walk = (n: RawUiaNode) => {
		if (n.id) all.push({ ref: n.id, attrs: (n.attributes ?? {}) as Attrs });
		for (const c of n.children ?? []) walk(c);
	};
	walk(out.snapshot.tree);
	return all;
}

export function find(nodes: Found[], role: string, name: string): Found {
	const hit = nodes.find((n) => n.attrs.role === role && n.attrs.name === name);
	if (!hit) throw new Error(`no [${role}] "${name}" in the tree`);
	return hit;
}

/** The fixture's status label — the only Text whose name starts "Status:". */
export function statusLine(nodes: Found[]): string {
	return nodes.find((n) => n.attrs.role === "Text" && n.attrs.name?.startsWith("Status:"))?.attrs.name ?? "";
}

/** Start any fixture script from this folder (e.g. "invoice-source.ps1"). */
export function launchScript(file: string, args: string[] = []): ChildProcess {
	const script = path.join(path.dirname(fileURLToPath(import.meta.url)), file);
	return spawn(
		"powershell",
		["-NoProfile", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-File", script, ...args],
		{ stdio: "ignore" },
	);
}
