/**
 * Click Element — operate a window by naming its elements, in order, and
 * enter values, as one sequence.
 *
 * Reason: three redesigns are recorded here, because each earlier one was
 * wrong in a way only real use showed (docs/fable-run.md):
 *
 * 1. A selector string handed to Terminator, which moved the real cursor and
 *    said "clicked" whatever happened.
 * 2. One `ref` per call (`e274`): the model miscopied the numbers and sent
 *    every click as one blind batch.
 * 3. Names in one sequence — but a number had to be spelled out one button
 *    per digit, and the model miscounted a run of zeros.
 *
 * Now an item is either an element's NAME or a value to enter, `{ enter }`.
 * The engine resolves names against the window as it is at that moment,
 * turns values into key presses itself, stops at the first step it can't do,
 * and reports what every step did. Before anything is sent, every number the
 * agent is about to enter must be one the user gave or a window showed
 * (provenance.ts) — so a value it worked out in its head is refused.
 */

import { Type, type Static } from "@sinclair/typebox";
import type { AgentTool } from "@mariozechner/pi-agent-core";
import { doSequence, observedText, type ActionKind, type SequenceResult, type SequenceStep } from "./engine-client.js";
import { sequenceToolResult, type ActionDetails } from "./action-format.js";
import { batchStopped, noteAction } from "./turn-guard.js";
import {
	noteObserved,
	numbersFromKeyRuns,
	overlongKeyRuns,
	spelledOutMessage,
	unsourced,
	unsourcedMessage,
} from "./provenance.js";

const Item = Type.Union([
	Type.String({ description: "An element's NAME, exactly as the window's tree shows it." }),
	Type.Object(
		{ enter: Type.String({ description: 'A value to enter as one step, e.g. "128" or "INV-2043".' }) },
		{ description: "A value to enter. The engine presses the right keys (or types it) — never spell a value out key by key." },
	),
]);

const ClickElementParams = Type.Object({
	window: Type.String({
		description: 'The window to act in, by its title — e.g. "Calculator", "Invoice 114 - Notepad".',
	}),
	elements: Type.Array(Item, {
		minItems: 1,
		description:
			"What to do, IN ORDER, as one list. Each item is an element NAME exactly as it appears in the window's tree " +
			'(the text after the [Role]), or { "enter": "<value>" } to enter a number or text. Example for a keypad: ' +
			'["Clear", { "enter": "128" }, "Multiply by", { "enter": "46" }, "Equals"]. ' +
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
					'Applies to every named element in the list. "click" (default) does what a single click would: press ' +
					'a button, tick a checkbox, select a list row or tab, open a menu. "open" is a double-click: open a ' +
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

function refused(window: string, count: number, why: string): SequenceResult {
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

/** How an item is shown in the feed and in results: a name as-is, a value in quotes. */
function shown(item: Static<typeof Item>): string {
	return typeof item === "string" ? item.trim() : `"${item.enter}"`;
}

/** Numbers the agent is about to enter that it has no source for. */
function inventedNumbers(items: Static<typeof Item>[]): string[] {
	const values = items.filter((i): i is { enter: string } => typeof i !== "string").map((i) => i.enter);
	const names = items.map((i) => (typeof i === "string" ? i : "|"));
	const candidates = [...values, ...numbersFromKeyRuns(names)];
	return [...new Set(candidates.flatMap((v) => unsourced(v)))];
}

export const clickElement: AgentTool<typeof ClickElementParams, ActionDetails> = {
	name: "click_element",
	label: "Click Element",
	description:
		"Operate a window: click elements by NAME and enter values, in order, as ONE call — a whole sequence goes in " +
		"one list, because you only see results after a call returns. Works on windows in the BACKGROUND: it does not " +
		"move the user's mouse or take focus. Enter numbers and text as values ({ enter }), never key by key. Only " +
		"enter numbers the user gave or a window has shown; to use a value that needs working out, have the app work " +
		"it out and read its result first. The result starts with a verdict — OK, UNCONFIRMED, NO CHANGE, SENT, " +
		"REFUSED (nothing done: disabled, not found, ambiguous, or an unsourced number) or FAILED — then lists each " +
		"step as \"element → what it did\" and what the window shows now. It stops at the first step it cannot do " +
		"and names the steps it did not attempt. Elements marked (disabled) cannot be clicked; a checkbox shows " +
		"(checked)/(unchecked) — clicking a checked one unchecks it. If an app keeps earlier input, start the list " +
		"with its own reset control. To find something that isn't visible, you may press a toggle, open a menu, " +
		"dropdown or tab just to look — the result lists what appeared or changed. Afterwards close or undo what you " +
		"opened ONLY to look, but keep any change the task needed. Never press anything that saves, sends, deletes or " +
		"can't be undone just to look.",
	parameters: ClickElementParams,

	async execute(_toolCallId, params, signal) {
		if (signal?.aborted) throw new Error("Operation aborted");

		const action: ActionKind = params.action ?? "click";
		const items = params.elements.filter((i) => (typeof i === "string" ? i.trim().length > 0 : i.enter.length > 0));
		const asked = items.map(shown);
		const hasValues = items.some((i) => typeof i !== "string");
		const label = `${hasValues ? "Enter" : (VERB[action] ?? "Click")} ${asked.join(" · ")}`;
		const what = `${action} in "${params.window}"`;

		const stopped = batchStopped();
		const invented = stopped ? [] : inventedNumbers(items);
		const spelled = overlongKeyRuns(items.map((i) => (typeof i === "string" ? i : "|")));
		let result: SequenceResult;
		if (stopped) {
			result = refused(params.window, items.length, stopped);
		} else if (spelled.length > 0) {
			// Reason: a long number keyed digit by digit is how a run of zeros
			// gets miscounted. Refused before anything is clicked.
			result = refused(params.window, items.length, spelledOutMessage(spelled));
		} else if (items.length === 0) {
			result = refused(params.window, 0, "No elements were named, so nothing was done.");
		} else if (invented.length > 0) {
			result = refused(params.window, items.length, unsourcedMessage(invented));
		} else {
			const steps: SequenceStep[] = items.map((i) =>
				typeof i === "string" ? { target: i.trim(), action } : { enter: i.enter },
			);
			result = await doSequence(params.window, steps, signal);
			noteObserved(observedText(result));
		}

		noteAction(result.status, label);
		return sequenceToolResult(what, label, asked, result);
	},
};
