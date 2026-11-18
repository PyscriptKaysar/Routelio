/**
 * Type Text — put text into a field.
 *
 * Reason: with a field named, the engine sets the field's value directly (no
 * focus, no keystrokes) and then reads the field back to confirm it holds the
 * text. Without a field there is nothing to check against, so it falls back
 * to real keystrokes into whatever is focused in the window — the foreground
 * tier, reported as such.
 */

import { Type, type Static } from "@sinclair/typebox";
import type { AgentTool } from "@mariozechner/pi-agent-core";
import { doSequence, notDone, observedText, sendKeys } from "./engine-client.js";
import { noteObserved, unsourced, unsourcedMessage } from "./provenance.js";
import { sequenceToolResult, toToolResult, type ActionDetails } from "./action-format.js";
import { batchStopped, noteAction } from "./turn-guard.js";

const TypeTextParams = Type.Object({
	window: Type.String({
		description: 'The window to type in, by its title — e.g. "Routelio Test Form", "Untitled - Notepad".',
	}),
	text: Type.String({ description: "The text to enter." }),
	field: Type.Optional(
		Type.String({
			description:
				"The field to fill, by its NAME exactly as it appears in the window's tree — e.g. \"Customer name\", " +
				'"File name:", "Text editor". ALWAYS pass this when the field is in the tree: it works in the ' +
				'background and the result is verified. Use a ref ("#e12") only if the field has no name or the ' +
				"name is ambiguous.",
		}),
	),
	replace: Type.Optional(
		Type.Boolean({
			description:
				"With a field: true REPLACES the field's whole content (use for form fields, search boxes, " +
				"address bars, dropdown values). Default false APPENDS to what is already there — the safe " +
				"choice for documents, since it can't erase the user's work.",
		}),
	),
});

type TypeTextParams = Static<typeof TypeTextParams>;

function preview(text: string): string {
	const flat = text.replace(/\s+/g, " ").trim();
	return flat.length > 40 ? `${flat.slice(0, 37)}…` : flat;
}

export const typeText: AgentTool<typeof TypeTextParams, ActionDetails> = {
	name: "type_text",
	label: "Type Text",
	description:
		"Enter text into a field of a window. Name the field (as it appears in the window's tree): the text is set " +
		"directly in the BACKGROUND and the field is read back to confirm it. replace: true overwrites the field; " +
		"the default appends. Without a field, real keystrokes go to the window's focused control (this brings it " +
		"to the front, and the result can't be verified against a field).",
	parameters: TypeTextParams,

	async execute(_toolCallId, params, signal) {
		if (signal?.aborted) throw new Error("Operation aborted");

		const shown = `"${preview(params.text)}"`;
		const stopped = batchStopped();
		if (stopped) {
			const label = `Type ${shown}`;
			noteAction("refused", label);
			return toToolResult("type_text", label, notDone(stopped, "refused"));
		}

		// Reason: the same rule as click_element — a number the agent made up
		// is never typed. See provenance.ts.
		const invented = unsourced(params.text);
		if (invented.length > 0) {
			const label = `Type ${shown}`;
			noteAction("refused", label);
			return toToolResult("type_text", label, notDone(unsourcedMessage(invented), "refused"));
		}

		if (params.field) {
			const field = params.field.trim();
			const label = `Type ${shown} into ${field}`;
			const result = await doSequence(
				params.window,
				[{ target: field, action: "set_text", text: params.text, replace: params.replace ?? false }],
				signal,
			);
			noteObserved(observedText(result));
			noteAction(result.status, label);
			return sequenceToolResult(`type_text into "${field}" in "${params.window}"`, label, [field], result);
		}

		const label = `Type ${shown} in ${params.window}`;
		const result = await sendKeys(params.window, { text: params.text }, signal);
		noteObserved(observedText(result));
		noteAction(result.status, label);
		return toToolResult(`type_text into the focused control of "${params.window}"`, label, result);
	},
};
