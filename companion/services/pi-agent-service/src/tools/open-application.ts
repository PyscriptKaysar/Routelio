/**
 * Open Application — launch an app, or find it if it's already open.
 *
 * Reason: launching is the one job still done through Terminator (it knows
 * how to resolve "Calculator" or "Word" to a real app, including Store apps).
 * Everything after the launch goes through the engine: "it opened" is only
 * claimed once the engine can actually read the new window, and the result
 * carries that window's refs so the next action needs no extra look.
 *
 * An app that is already open is NOT pulled to the front — actions work in
 * the background, so there's no reason to take the user's focus.
 */

import { Type, type Static } from "@sinclair/typebox";
import type { AgentTool, AgentToolResult } from "@mariozechner/pi-agent-core";
// @ts-ignore — Terminator is a CJS native module
import { Desktop } from "@mediar-ai/terminator";
import { snapshot, type Snapshot } from "./engine-client.js";
import { flattenAttributes, renderTree } from "./screen-utils.js";
import { revealLine } from "./reveal.js";
import { noteObserved } from "./provenance.js";
import type { ActionDetails } from "./action-format.js";

const OpenApplicationParams = Type.Object({
	name: Type.String({
		description:
			'Name of the application, as a person would say it: "Calculator", "Notepad", "Chrome", ' +
			'"Microsoft Edge", "File Explorer", "Word", "Excel", "Settings".',
	}),
});

type OpenApplicationParams = Static<typeof OpenApplicationParams>;

// Reason: a first look at a freshly opened app only needs enough of the tree
// to start acting; the model can read the full window if it needs more.
const TREE_CHARS = 15_000;
const WINDOW_WAIT_MS = 8_000;
const POLL_MS = 400;

// Reason: a window exists before its content does. Measured on Calculator:
// 0.4s after launch the window is there with an EMPTY tree; the buttons arrive
// at 0.8s. "Opened" with nothing in it sent the model looking for elements
// that weren't listed. So: wait until the tree has stopped growing.
function countNodes(node: { children?: unknown[] }): number {
	let n = 1;
	for (const c of (node.children ?? []) as Array<{ children?: unknown[] }>) n += countNodes(c);
	return n;
}
const MIN_NODES = 6;

let desktop: InstanceType<typeof Desktop> | null = null;
function getDesktop(): InstanceType<typeof Desktop> {
	if (!desktop) desktop = new Desktop();
	return desktop;
}

/** Record a window's contents as a source for entered values (provenance.ts). */
function observed(text: string): string {
	noteObserved(text);
	return text;
}

function describe(snap: Snapshot): string {
	const reveal = revealLine(flattenAttributes(snap.tree));
	return [
		`**Window**: ${snap.windowName}`,
		"**UI Tree** (live — every element has a ref after #):",
		renderTree(snap.tree, TREE_CHARS),
		...(reveal ? ["", reveal] : []),
	].join("\n");
}

function result(
	name: string,
	status: ActionDetails["status"],
	summary: string,
	body: string | null,
	window: string | null,
	foreground: boolean,
): AgentToolResult<ActionDetails> {
	return {
		content: [{ type: "text" as const, text: body ? `${summary}\n\n${body}` : summary }],
		details: {
			kind: "action",
			label: `Open ${name}`,
			status,
			summary,
			method: status === "failed" ? null : "launch",
			foreground,
			target: null,
			window,
			changes: [],
			tookMs: 0,
		},
	};
}

export const openApplication: AgentTool<typeof OpenApplicationParams, ActionDetails> = {
	name: "open_application",
	label: "Open Application",
	description:
		"Open a desktop application, or locate it if it is already running. Returns the app window's live UI tree " +
		"with refs, so you can act on it straight away. An app that is already open is left where it is (not " +
		"brought to the front). Never open apps with the Win key or by typing into Start.",
	parameters: OpenApplicationParams,

	async execute(_toolCallId, params, signal) {
		if (signal?.aborted) throw new Error("Operation aborted");

		const existing = await snapshot(params.name, signal);
		if (existing.ok) {
			const woken = existing.snapshot.restored
				? " It had been minimised, so it was brought back on screen — without taking focus."
				: " It was left where it is — you can act on it in the background.";
			return result(
				params.name,
				"ok",
				`"${params.name}" is already open ("${existing.snapshot.windowName}").${woken}`,
				observed(describe(existing.snapshot)),
				existing.snapshot.windowName,
				false,
			);
		}

		// Reason: "several windows fit that name" is not "the app isn't open".
		// Launching here would start a duplicate and then act on a coin-flip.
		if (existing.ambiguous) {
			return result(params.name, "refused", `REFUSED — nothing was opened. ${existing.error}`, null, null, false);
		}

		try {
			getDesktop().openApplication(params.name, false, false);
		} catch (err) {
			const reason = err instanceof Error ? err.message : String(err);
			return result(
				params.name,
				"failed",
				`FAILED to open "${params.name}": ${reason}. Nothing was opened — check the application name.`,
				null,
				null,
				false,
			);
		}

		// Reason: "opened" is only true once the window exists and can be read.
		const deadline = Date.now() + WINDOW_WAIT_MS;
		let lastError = "";
		let lastSize = -1;
		while (Date.now() < deadline) {
			if (signal?.aborted) throw new Error("Operation aborted");
			await new Promise((r) => setTimeout(r, POLL_MS));
			const opened = await snapshot(params.name, signal);
			if (opened.ok) {
				const size = countNodes(opened.snapshot.tree);
				const settled = size >= MIN_NODES && size === lastSize;
				lastSize = size;
				if (!settled) continue;
				return result(
					params.name,
					"ok",
					`Opened "${params.name}" — its window "${opened.snapshot.windowName}" is up. (A new window takes the foreground; that is Windows' behaviour.)`,
					observed(describe(opened.snapshot)),
					opened.snapshot.windowName,
					true,
				);
			}
			lastError = opened.error;
		}

		return result(
			params.name,
			"unconfirmed",
			`UNCONFIRMED: the launch command for "${params.name}" was accepted, but no window matching that name appeared within ${WINDOW_WAIT_MS / 1000}s. ` +
				`Do not assume it is open. ${lastError}`,
			null,
			null,
			true,
		);
	},
};
