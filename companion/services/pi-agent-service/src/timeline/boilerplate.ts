/**
 * Learn which lines are navigation chrome, and drop them.
 *
 * Reason: measured on real captures — six of nine extracted lines from a Monash
 * page were "Skip to main content / Home / Dashboard / My units / ...". That
 * appears on every page of the site and would be stored thousands of times.
 *
 * No hardcoded word list. The rule is structural and works on any app or site:
 * a line that appears under MANY DIFFERENT window titles of the same app is
 * chrome; a line that belongs to one page is content. "Dashboard" shows up on
 * every Monash page; "Group Project Meeting Minutes" shows up on one.
 *
 * It learns as it goes, so the first few captures of a new site keep their
 * boilerplate. That is the correct trade — better to store some junk early than
 * to throw away real content we haven't seen enough of yet.
 */

import crypto from "node:crypto";
import type Database from "better-sqlite3";

// Reason: three distinct windows is enough to tell a nav item from a heading,
// and low enough to start helping within a few pages of browsing.
const BOILERPLATE_WINDOW_THRESHOLD = 3;

// Reason: long lines are prose, not nav. A sentence that happens to recur is
// almost certainly content (a repeated paragraph, a code comment), and losing
// it would be worse than keeping it.
const MAX_BOILERPLATE_LINE_CHARS = 60;

function hash(s: string): string {
	return crypto.createHash("sha256").update(s).digest("hex").slice(0, 16);
}

/**
 * Record which lines were seen, and return the text with learned chrome removed.
 *
 * Called once per timeline record, inside the worker's transaction.
 */
export function stripBoilerplate(
	db: Database.Database,
	app: string,
	windowName: string,
	text: string,
): string {
	if (!text) return text;

	const windowHash = hash(windowName);
	const lines = text.split("\n");

	const getStat = db.prepare(
		`SELECT distinct_windows, last_window_hash FROM timeline_line_stats
		 WHERE app = ? AND line_hash = ?`,
	);
	const insertStat = db.prepare(
		`INSERT INTO timeline_line_stats (app, line_hash, distinct_windows, last_window_hash)
		 VALUES (?, ?, 1, ?)`,
	);
	const bumpStat = db.prepare(
		`UPDATE timeline_line_stats
		 SET distinct_windows = distinct_windows + 1, last_window_hash = ?
		 WHERE app = ? AND line_hash = ?`,
	);

	const kept: string[] = [];

	for (const line of lines) {
		// Reason: only short lines are ever candidates for chrome.
		if (line.length > MAX_BOILERPLATE_LINE_CHARS) {
			kept.push(line);
			continue;
		}

		const lineHash = hash(line);
		const stat = getStat.get(app, lineHash) as
			| { distinct_windows: number; last_window_hash: string | null }
			| undefined;

		if (!stat) {
			insertStat.run(app, lineHash, windowHash);
			kept.push(line);
			continue;
		}

		// Reason: only count a new window once per line, so staring at one page
		// for ten minutes doesn't make its headings look like navigation.
		let distinct = stat.distinct_windows;
		if (stat.last_window_hash !== windowHash) {
			bumpStat.run(windowHash, app, lineHash);
			distinct += 1;
		}

		if (distinct < BOILERPLATE_WINDOW_THRESHOLD) kept.push(line);
	}

	return kept.join("\n");
}

/** Diagnostics — what has been classified as chrome, and for which apps. */
export function boilerplateStats(
	db: Database.Database,
): { app: string; learnedLines: number; classifiedAsChrome: number }[] {
	return db
		.prepare(
			`SELECT app,
			        COUNT(*) AS learnedLines,
			        SUM(CASE WHEN distinct_windows >= ? THEN 1 ELSE 0 END) AS classifiedAsChrome
			 FROM timeline_line_stats GROUP BY app ORDER BY learnedLines DESC`,
		)
		.all(BOILERPLATE_WINDOW_THRESHOLD) as {
		app: string;
		learnedLines: number;
		classifiedAsChrome: number;
	}[];
}
