/**
 * List open windows.
 *
 * Reason: asks the engine for the windows open RIGHT NOW. It used to read the
 * stored `frame_context` row, which is up to 2s old and keeps only 12
 * windows — so on a busy desktop a window could be open and simply not
 * listed, and the model concluded it didn't exist. The stored list is kept
 * only as a fallback for when the engine is down, and says so.
 */

import { Type, type Static } from "@sinclair/typebox";
import type { AgentTool } from "@mariozechner/pi-agent-core";
import Database from "better-sqlite3";
import { getDbPath } from "./db-path.js";
import { openWindows } from "./engine-client.js";

const ListWindowsParams = Type.Object({});

interface VisibleWindow {
	app_name: string;
	title: string;
	z: number;
	x: number;
	y: number;
	width: number;
	height: number;
}

interface ListWindowsDetails {
	timestamp: string;
	focusedApp: string;
	focusedTitle: string;
	windowCount: number;
}

export const listWindows: AgentTool<typeof ListWindowsParams, ListWindowsDetails> = {
	name: "list_windows",
	label: "List Windows",
	description:
		"List every window open on the user's desktop right now, front to back, as `app — title`. " +
		"Use the TITLE when naming a window to another tool.",
	parameters: ListWindowsParams,

	async execute(_toolCallId, _params, signal) {
		if (signal?.aborted) throw new Error("Operation aborted");

		const live = await openWindows(signal);
		if (live) {
			const focused = live.find((w) => w.foreground);
			const lines = [
				`Open windows right now (${live.length}), front to back:`,
				...live.map((w) => `${w.app || "?"} — ${w.title}${w.foreground ? " [FOCUSED]" : ""}`),
			];
			return {
				content: [{ type: "text", text: lines.join("\n") }],
				details: {
					timestamp: new Date().toISOString(),
					focusedApp: focused?.app ?? "",
					focusedTitle: focused?.title ?? "",
					windowCount: live.length,
				},
			};
		}

		// Engine unreachable — fall back to the last stored list.
		const db = new Database(getDbPath(), { readonly: true, fileMustExist: true });

		try {
			// Reason: Get the most recent frame_context row — it has the full
			// visible_windows_json array with up to 12 windows sorted by z-order.
			const row = db
				.prepare(
					`
				SELECT fc.focused_app, fc.focused_title, fc.visible_windows_json, fc.created_at
				FROM frame_context fc
				ORDER BY fc.created_at DESC
				LIMIT 1
				`,
				)
				.get() as
				| {
						focused_app: string | null;
						focused_title: string | null;
						visible_windows_json: string;
						created_at: string;
				  }
				| undefined;

			if (!row) {
				return {
					content: [{ type: "text", text: "No window context available. The capture engine may not be running." }],
					details: {
						timestamp: new Date().toISOString(),
						focusedApp: "",
						focusedTitle: "",
						windowCount: 0,
					},
				};
			}

			const windows: VisibleWindow[] = JSON.parse(row.visible_windows_json);
			const focusedApp = row.focused_app ?? "Unknown";
			const focusedTitle = row.focused_title ?? "Unknown";

			// Reason: Simple "app — title" format, one window per line.
			// Pixel coordinates (x, y, width, height, z-order) removed because
			// the LLM doesn't use them for answering questions. Saves tokens.
			const lines: string[] = [
				"(The engine is not reachable — this is the last STORED list. It may be out of date and holds at most 12 windows.)",
				`Visible windows (${windows.length}):`,
				`Focused: ${focusedApp} — ${focusedTitle}`,
				"",
			];

			for (const win of windows) {
				const focused = win.app_name === focusedApp && win.title === focusedTitle ? " [FOCUSED]" : "";
				lines.push(`${win.app_name} — ${win.title}${focused}`);
			}

			return {
				content: [{ type: "text", text: lines.join("\n") }],
				details: {
					timestamp: row.created_at,
					focusedApp,
					focusedTitle,
					windowCount: windows.length,
				},
			};
		} finally {
			db.close();
		}
	},
};
