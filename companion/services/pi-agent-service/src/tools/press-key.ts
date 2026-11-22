/**
 * Press Key — a key or shortcut sent to a window.
 *
 * Reason: keystrokes are the one thing that can't be done behind the user's
 * back — Windows delivers them to whatever is in front. So this is the
 * foreground tier: the engine brings the window forward, sends the keys, and
 * gives the foreground back straight away. (It no longer waits for the user
 * to stop typing first — that was tried and not wanted.)
 */

import { Type, type Static } from "@sinclair/typebox";
import type { AgentTool } from "@mariozechner/pi-agent-core";
import { notDone, observedText, sendKeys } from "./engine-client.js";
import { noteObserved } from "./provenance.js";
import { unsourcedShortcut, unsourcedShortcutMessage } from "./shortcut-guard.js";
import { toToolResult, type ActionDetails } from "./action-format.js";
import { batchStopped, noteAction } from "./turn-guard.js";

const PressKeyParams = Type.Object({
	key: Type.String({
		description:
			'A key or combination, written with "+": "Enter", "Tab", "Escape", "Backspace", "Delete", "Space", ' +
			'"Up", "Down", "Left", "Right", "Home", "End", "PageUp", "PageDown", "F5", ' +
			'"Ctrl+S", "Ctrl+A", "Ctrl+Shift+S", "Alt+F4".',
	}),
	window: Type.String({
		description:
			"The window that should receive the key — an app or title name from the open-windows list " +
			'(e.g. "Notepad", "Chrome"). Required: keys always go to a named window, never to "wherever".',
	}),
});

type PressKeyParams = Static<typeof PressKeyParams>;

export const pressKey: AgentTool<typeof PressKeyParams, ActionDetails> = {
	name: "press_key",
	label: "Press Key",
	description:
		"Press a key or keyboard shortcut in a window. Unlike click_element and type_text-with-ref, this needs the " +
		"REAL keyboard: the window is brought to the front briefly, then focus is handed back. Prefer clicking a " +
		"button or menu item by name when one does the same job (it works in the background and is verified). " +
		"The result lists what changed; if nothing visibly changed it says SENT, which is not proof it worked. " +
		"A shortcut with Ctrl, Alt or Win is pressed only if the user gave it or a window shows it — never guess one.",
	parameters: PressKeyParams,

	async execute(_toolCallId, params, signal) {
		if (signal?.aborted) throw new Error("Operation aborted");

		const label = `Press ${params.key} in ${params.window}`;
		const stopped = batchStopped();
		// Reason: a guessed shortcut closed the founder's Notepad. See shortcut-guard.ts.
		const guessed = stopped ? null : unsourcedShortcut(params.key);
		const result = stopped
			? notDone(stopped, "refused")
			: guessed
				? notDone(unsourcedShortcutMessage(params.key), "refused")
				: await sendKeys(params.window, { keys: params.key }, signal);
		noteObserved(observedText(result));
		noteAction(result.status, label);
		return toToolResult(`press_key ${params.key} in "${params.window}"`, label, result);
	},
};
