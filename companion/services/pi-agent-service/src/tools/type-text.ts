/**
 * Type Text — put text into a field.
 *
 * Reason: with a ref, the engine sets the field's value directly (no focus,
 * no keystrokes) and then reads the field back to confirm it holds the text.
 * Without a ref there is no field to check, so it falls back to real
 * keystrokes into whatever is focused in the named window — the foreground
 * tier, reported as such.
 */

import { Type, type Static } from "@sinclair/typebox";
import type { AgentTool } from "@mariozechner/pi-agent-core";
import { act, notDone, sendKeys } from "./engine-client.js";
import { toToolResult, targetName, type ActionDetails } from "./action-format.js";

const TypeTextParams = Type.Object({
	text: Type.String({ description: "The text to enter." }),
	ref: Type.Optional(
		Type.String({
			description:
				'Ref of the field to fill, e.g. "e12" (from a LIVE get_screen_context). ALWAYS pass this when the ' +
				"field is in the tree — it works in the background and the result is verified.",
		}),
	),
	replace: Type.Optional(
		Type.Boolean({
			description:
				"With a ref: true REPLACES the field's whole content (use for form fields, search boxes, " +
				"address bars, dropdown values). Default false APPENDS to what is already there — the safe " +
				"choice for documents, since it can't erase the user's work.",
		}),
	),
	window: Type.Optional(
		Type.String({
			description:
				"Only when there is NO ref: the window whose currently focused control should receive real " +
				"keystrokes. This briefly brings that window to the front.",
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
		"Enter text into a field. Pass the field's ref (from get_screen_context with live: true): the text is set " +
		"directly in the BACKGROUND and the field is read back to confirm it. replace: true overwrites the field; " +
		"the default appends. Without a ref, pass window to send real keystrokes to that window's focused control " +
		"(brings it to the front; the result can't be verified against a field).",
	parameters: TypeTextParams,

	async execute(_toolCallId, params, signal) {
		if (signal?.aborted) throw new Error("Operation aborted");

		if (params.ref) {
			const result = await act(
				params.ref,
				"set_text",
				{ text: params.text, replace: params.replace ?? false },
				signal,
			);
			const name = targetName(result.target);
			const label = `Type "${preview(params.text)}"${name ? ` into "${name}"` : ""}`;
			return toToolResult(`type_text into ${params.ref}`, label, result);
		}

		if (!params.window) {
			// Reason: no ref and no window means "type wherever" — on a live
			// desktop that is the user's own foreground app. Never guess.
			const result = notDone(
				"Not done: type_text needs either a ref (preferred) or a window. Read the window with live: true to get the field's ref.",
				"refused",
			);
			return toToolResult("type_text", `Type "${preview(params.text)}"`, result);
		}

		const result = await sendKeys(params.window, { text: params.text }, signal);
		return toToolResult(
			`type_text into the focused control of "${params.window}"`,
			`Type "${preview(params.text)}" in ${params.window}`,
			result,
		);
	},
};
