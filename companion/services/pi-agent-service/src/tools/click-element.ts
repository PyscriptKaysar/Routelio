/**
 * Click Element — operate a control by its ref.
 *
 * Reason: this used to take a selector string the model wrote from memory
 * ("name:Save && role:Button") and hand it to Terminator, which re-searched
 * the screen, moved the real cursor, and returned "clicked" whether or not
 * anything happened. Now it takes the ref the model was shown in a live read;
 * the engine operates that exact control through a UIA pattern (no mouse, no
 * focus) and reports what changed. See `routelio-engine/src/hands/`.
 */

import { Type, type Static } from "@sinclair/typebox";
import type { AgentTool } from "@mariozechner/pi-agent-core";
import { act, type ActionKind } from "./engine-client.js";
import { toToolResult, targetName, type ActionDetails } from "./action-format.js";

const ClickElementParams = Type.Object({
	ref: Type.String({
		description:
			'The element\'s ref, exactly as shown after "#" in a LIVE get_screen_context result or in a previous ' +
			'action\'s "what changed" list — e.g. "e12". Refs do not exist in stored (non-live) reads.',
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
					'"click" (default) does what a single click would: press a button, tick a checkbox, select a ' +
					'list row or tab, open a menu. "open" is a double-click: open a file or folder, follow a link. ' +
					'"right_click" opens the context menu. The others force one specific behaviour.',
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

export const clickElement: AgentTool<typeof ClickElementParams, ActionDetails> = {
	name: "click_element",
	label: "Click Element",
	description:
		"Click / open / select / toggle a UI element by its ref. Works on windows in the BACKGROUND — it does not " +
		"move the user's mouse or take focus. Get refs from get_screen_context with live: true. " +
		"The result states whether the click had an effect and lists what changed in the window; " +
		"elements marked (disabled) are refused, not clicked.",
	parameters: ClickElementParams,

	async execute(_toolCallId, params, signal) {
		if (signal?.aborted) throw new Error("Operation aborted");

		const action: ActionKind = params.action ?? "click";
		const result = await act(params.ref, action, {}, signal);

		const verb = VERB[action] ?? "Click";
		const name = targetName(result.target);
		const label = name ? `${verb} "${name}"` : `${verb} ${params.ref}`;
		return toToolResult(`${action} ${params.ref}`, label, result);
	},
};
