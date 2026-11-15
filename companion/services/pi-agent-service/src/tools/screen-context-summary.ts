/**
 * Builds a compact screen context summary to pre-attach to user messages.
 *
 * Reason: Eliminates the need for the LLM to call list_windows as a
 * separate tool just to know what apps are open. Pre-attaching this
 * saves one full LLM round trip (~500-2000ms) on every question.
 * Inspired by the old chat.rs approach that pre-attached OCR context.
 *
 * Cost: Zero — this is string concatenation from SQLite data, no LLM call.
 * Token overhead: ~50-100 tokens (negligible vs 17K+ without this).
 */

import Database from "better-sqlite3";
import { getDbPath } from "./db-path.js";
import { openWindows } from "./engine-client.js";

const short = (title: string) => (title.length > 50 ? `${title.slice(0, 47)}...` : title);

/**
 * The same summary, from the engine's live window list.
 *
 * Reason: the stored list is capped at 12 windows and up to 2s old. The model
 * treats this block as the truth about what is open, so a window missing
 * from it was reported as "not open". Falls back to the stored summary when
 * the engine can't be reached.
 */
export async function buildLiveScreenSummary(): Promise<string | null> {
	const windows = await openWindows();
	if (!windows || windows.length === 0) return buildScreenSummary();

	const focused = windows.find((w) => w.foreground);
	const others = windows.filter((w) => w !== focused).map((w) => `${w.app || "?"} (${short(w.title)})`);
	const lines = ["[Screen context]", `Focused: ${focused ? `${focused.app} — ${focused.title}` : "(nothing)"}`];
	if (others.length > 0) lines.push(`Open: ${others.join(", ")}`);
	return lines.join("\n");
}

interface VisibleWindow {
	app_name: string;
	title: string;
}

/**
 * Build a compact one-line-per-app summary of the user's screen.
 * Returns null if no data is available (engine not running).
 *
 * Example output:
 * ```
 * [Screen context]
 * Focused: Chrome — GitHub Billing/Budgets
 * Open: VS Code (output.md), Chrome (Tradovate), Edge (WhatsApp), DB Browser
 * ```
 */
export function buildScreenSummary(): string | null {
	let db: Database.Database;
	try {
		db = new Database(getDbPath(), { readonly: true, fileMustExist: true });
	} catch {
		return null;
	}

	try {
		const row = db
			.prepare(
				`SELECT fc.focused_app, fc.focused_title, fc.visible_windows_json
				 FROM frame_context fc
				 ORDER BY fc.created_at DESC
				 LIMIT 1`,
			)
			.get() as
			| { focused_app: string | null; focused_title: string | null; visible_windows_json: string }
			| undefined;

		if (!row) return null;

		const windows: VisibleWindow[] = JSON.parse(row.visible_windows_json);
		if (windows.length === 0) return null;

		const focusedApp = row.focused_app ?? "Unknown";
		const focusedTitle = row.focused_title ?? "";

		// Reason: Build a compact line listing other open apps.
		// Format: "App (title)" but truncate long titles to keep it brief.
		// Skip the focused window — it's already shown on its own line.
		const otherApps: string[] = [];
		for (const win of windows) {
			if (win.app_name === focusedApp && win.title === focusedTitle) continue;

			// Reason: Truncate long titles (e.g., "My Very Long Document Title — Google Docs")
			// to keep the summary compact. 50 chars is enough for the LLM to identify the content.
			const shortTitle = win.title.length > 50 ? `${win.title.slice(0, 47)}...` : win.title;
			otherApps.push(shortTitle ? `${win.app_name} (${shortTitle})` : win.app_name);
		}

		const lines = [
			"[Screen context]",
			`Focused: ${focusedApp} — ${focusedTitle}`,
		];

		if (otherApps.length > 0) {
			lines.push(`Open: ${otherApps.join(", ")}`);
		}

		return lines.join("\n");
	} finally {
		db.close();
	}
}
