/**
 * List visible windows tool
 *
 * Reason: Gives the agent awareness of ALL open windows, not just
 * the foreground one. Queries frame_context.visible_windows_json
 * which captures up to 12 visible (non-minimized) windows per frame.
 * Output is trimmed to app name + title only — pixel coordinates
 * (x, y, width, height, z-order) are omitted because the LLM doesn't
 * use them for Q&A tasks. This reduces token count ~60%.
 */

import { Type, type Static } from "@sinclair/typebox";
import type { AgentTool } from "@mariozechner/pi-agent-core";
import Database from "better-sqlite3";
import { getDbPath } from "./db-path.js";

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
		"List all currently visible (non-minimized) windows on the user's screen. Returns app names and window titles. Use this to understand the user's workspace.",
	parameters: ListWindowsParams,

	async execute(_toolCallId, _params, signal) {
		if (signal?.aborted) throw new Error("Operation aborted");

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
