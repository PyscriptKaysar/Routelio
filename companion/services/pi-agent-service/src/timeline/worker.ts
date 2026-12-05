/**
 * Timeline worker — turns captured UIA trees into a searchable activity log.
 *
 * Reason: the engine already walks the foreground window every 2s and writes
 * uia_trees. This reads those rows; it never walks a window itself. That keeps
 * the perception path (get_screen_context, live read) completely untouched —
 * see the safety rule in plans/05-memory-timeline.md.
 *
 * Costs nothing per row: no embeddings, no LLM. Disk only.
 */

import { getWritableDb } from "../db.js";
import { toTimelineRecord, capText, contentHashOf } from "./extract.js";
import { stripBoilerplate, boilerplateStats } from "./boilerplate.js";
import { pruneTimeline, timelineSize } from "./retention.js";
import type Database from "better-sqlite3";

// Reason: matches the engine's 2s capture cadence closely enough to feel live,
// without waking constantly. Nothing here is time-critical.
const POLL_INTERVAL_MS = 5_000;
const BATCH_SIZE = 40;
// Reason: prune is cheap but pointless to run every cycle.
const PRUNE_EVERY_CYCLES = 60;

let timer: ReturnType<typeof setInterval> | null = null;
let busy = false;
let cycles = 0;

const status = {
	running: false,
	lastProcessedUiaId: 0,
	rowsWritten: 0,
	sessionsExtended: 0,
	skipped: 0,
	lastCycleAt: null as string | null,
	lastError: null as string | null,
};

// Exported for tests/test-timeline.ts: the checkpoint must work on a fresh DB.
export function readCheckpoint(db: Database.Database): number {
	const row = db
		.prepare("SELECT value FROM meta WHERE key = 'last_timeline_uia_id'")
		.get() as { value: string } | undefined;
	return row ? Number.parseInt(row.value, 10) : 0;
}

export function writeCheckpoint(db: Database.Database, id: number): void {
	db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)").run(
		"last_timeline_uia_id",
		String(id),
	);
}

export function startTimelineWorker(): void {
	if (timer) return;

	const db = getWritableDb();
	try {
		status.lastProcessedUiaId = readCheckpoint(db);
	} finally {
		db.close();
	}

	status.running = true;
	console.error(
		`[timeline] Started. Polling every ${POLL_INTERVAL_MS / 1000}s from uia_tree id ${status.lastProcessedUiaId}. No embeddings, no API calls.`,
	);

	setTimeout(() => void runCycle(), 2000);
	timer = setInterval(() => void runCycle(), POLL_INTERVAL_MS);
	timer.unref();
}

export function stopTimelineWorker(): void {
	if (timer) {
		clearInterval(timer);
		timer = null;
	}
	status.running = false;
}

async function runCycle(): Promise<void> {
	if (busy) return;
	busy = true;

	const db = getWritableDb();
	try {
		const trees = db
			.prepare(
				`SELECT id, timestamp, window_name, app_name, tree_json
				 FROM uia_trees WHERE id > ? ORDER BY id ASC LIMIT ?`,
			)
			.all(status.lastProcessedUiaId, BATCH_SIZE) as {
			id: number;
			timestamp: string;
			window_name: string | null;
			app_name: string | null;
			tree_json: string;
		}[];

		if (trees.length > 0) {
			const apply = db.transaction(() => {
				for (const tree of trees) {
					ingest(db, tree);
					status.lastProcessedUiaId = tree.id;
				}
				writeCheckpoint(db, status.lastProcessedUiaId);
			});
			apply();
		}

		cycles++;
		if (cycles % PRUNE_EVERY_CYCLES === 0) pruneTimeline(db);

		status.lastCycleAt = new Date().toISOString();
		status.lastError = null;
	} catch (err) {
		status.lastError = err instanceof Error ? err.message : String(err);
		console.error("[timeline] cycle failed:", err);
	} finally {
		db.close();
		busy = false;
	}
}

function ingest(
	db: Database.Database,
	tree: {
		id: number;
		timestamp: string;
		window_name: string | null;
		app_name: string | null;
		tree_json: string;
	},
): void {
	const record = toTimelineRecord(
		tree.tree_json,
		tree.window_name ?? "",
		tree.app_name ?? "",
	);
	if (!record) {
		status.skipped++;
		return;
	}

	// Reason: strip learned chrome, THEN cap, THEN hash the result. Hashing the
	// stored text (not the raw extract) is what makes sessions work — a page
	// whose only change is far below the cap collapses into one row instead of
	// producing a new one every capture.
	const stripped = stripBoilerplate(db, record.app, record.window, record.text);
	const cleanedText = capText(stripped);
	const contentHash = contentHashOf(record.app, record.window, record.url, cleanedText);

	// Reason: SESSIONS, NOT SAMPLES. If the newest row is the same content, the
	// user is still on it — extend that row instead of writing a duplicate. This
	// is what makes the measured 33% identical repeats free, and it gives every
	// row a real duration.
	const last = db
		.prepare(
			"SELECT id, content_hash FROM timeline ORDER BY ended_at DESC, id DESC LIMIT 1",
		)
		.get() as { id: number; content_hash: string } | undefined;

	if (last && last.content_hash === contentHash) {
		db.prepare("UPDATE timeline SET ended_at = ? WHERE id = ?").run(
			tree.timestamp,
			last.id,
		);
		status.sessionsExtended++;
		return;
	}

	db.prepare(
		`INSERT INTO timeline (started_at, ended_at, app, window, url, text, content_hash, source_uia_id)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
	).run(
		tree.timestamp,
		tree.timestamp,
		record.app,
		record.window,
		record.url,
		cleanedText,
		contentHash,
		tree.id,
	);
	status.rowsWritten++;
}

/** Live worker state, for GET /memory/status. */
export function getTimelineStatus() {
	const db = getWritableDb();
	try {
		const rows = (
			db.prepare("SELECT COUNT(*) AS n FROM timeline").get() as { n: number }
		).n;
		const pending = (
			db
				.prepare("SELECT COUNT(*) AS n FROM uia_trees WHERE id > ?")
				.get(status.lastProcessedUiaId) as { n: number }
		).n;
		const span = db
			.prepare("SELECT MIN(started_at) AS a, MAX(ended_at) AS b FROM timeline")
			.get() as { a: string | null; b: string | null };
		return {
			...status,
			rows,
			pendingTrees: pending,
			oldestEntry: span.a,
			newestEntry: span.b,
			sizeBytes: timelineSize(db),
			boilerplate: boilerplateStats(db),
		};
	} finally {
		db.close();
	}
}
