/**
 * Click Element — operate one or more controls in a window, by name.
 *
 * Reason: two redesigns are recorded here, because both were wrong first.
 *
 * 1. Originally: a selector string handed to Terminator, which moved the real
 *    cursor and said "clicked" whatever happened.
 * 2. Then: a single `ref` per call (`e274`). The engine was exact, but the
 *    model wasn't — asked for 128 × 46 it sent the wrong ref numbers 11 times
 *    out of 12 (it would send e282 for "2"), and it sent all seven clicks as
 *    one blind batch. See docs/fable-run.md, feedback 1.
 *
 * Now: the model names the elements, in order, in ONE call. The engine looks
 * each name up in the window as it is at that moment, operates it through a
 * UIA pattern (no mouse, no focus), stops at the first step it can't do, and
 * reports what every step did.
 */

import { Type, type Static } from "@sinclair/typebox";
import type { AgentTool } from "@mariozechner/pi-agent-core";
import { doSequence, type ActionKind, type SequenceResult } from "./engine-client.js";
import { sequenceToolResult, type ActionDetails } from "./action-format.js";
import { batchStopped, noteAction } from "./turn-guard.js";

const ClickElementParams = Type.Object({
	window: Type.String({
		description: 'The window to act in, by its title — e.g. "Calculator", "Invoice 114 - Notepad".',
	}),
	elements: Type.Array(Type.String(), {
		minItems: 1,
		description:
			"The elements to click, IN ORDER, each written as its NAME exactly as it appears in the window's tree " +
			'(the text after the [Role]) — e.g. ["One", "Two", "Eight", "Multiply by", "Four", "Six", "Equals"]. ' +
			"Put the whole sequence in this one list; do not split it across several calls. " +
			'Only if a result says a name is ambiguous, or the element has no name, use its ref instead, written "#e12".',
	}),
	action: Type.Optional(
		Type.Union(
			[
				Type.Literal("click"),
				Type.Literal("open"),
				Type.Literal("right_click"),
				Type.Literal("expand"),
				Type.Literal("collapse"),
				Type.Literal("select"),
				Type.Literal("toggle"),
			],
			{
				description:
					'Applies to every element in the list. "click" (default) does what a single click would: press a ' +
					'button, tick a checkbox, select a list row or tab, open a menu. "open" is a double-click: open a ' +
					'file or folder, follow a link. "right_click" opens the context menu.',
			},
		),
	),
});

type ClickElementParams = Static<typeof ClickElementParams>;

const VERB: Record<string, string> = {
	click: "Click",
	open: "Open",
	right_click: "Right-click",
	expand: "Expand",
	collapse: "Collapse",
	select: "Select",
	toggle: "Toggle",
};

function skipped(window: string, count: number, why: string): SequenceResult {
	return {
		status: "refused",
		summary: why,
		window,
		foreground: false,
		steps: [],
		requested: count,
		changes: { added: [], removed: [], changed: [], omitted: 0 },
		tookMs: 0,
	};
}

export const clickElement: AgentTool<typeof ClickElementParams, ActionDetails> = {
	name: "click_element",
	label: "Click Element",
	description:
		"Click one or more UI elements in a window, by NAME, in order — a whole key sequence goes in ONE call. " +
		"Works on windows in the BACKGROUND: it does not move the user's mouse or take focus. " +
		"The result lists each step with the element that was actually clicked and what it did, then what the " +
		"window shows now. It stops at the first step it cannot do (disabled, not found, ambiguous) and says " +
		"which steps were not attempted.",
	parameters: ClickElementParams,

	async execute(_toolCallId, params, signal) {
		if (signal?.aborted) throw new Error("Operation aborted");

		const action: ActionKind = params.action ?? "click";
		const verb = VERB[action] ?? "Click";
		const names = params.elements.map((e) => e.trim()).filter((e) => e.length > 0);
		const label = `${verb} ${names.join(" · ")}`;
		const what = `${action} in "${params.window}"`;

		const stopped = batchStopped();
		const result = stopped
			? skipped(params.window, names.length, stopped)
			: names.length === 0
				? skipped(params.window, 0, "No elements were named, so nothing was done.")
				: await doSequence(
						params.window,
						names.map((target) => ({ target, action })),
						signal,
					);

		noteAction(result.status, label);
		return sequenceToolResult(what, label, names, result);
	},
};
