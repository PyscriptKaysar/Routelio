/**
 * Timeline tables — the cheap memory layer.
 *
 * Reason: docs/design/memory-layer.md Part 4 — embedding raw captures costs
 * ~13.2M tokens/hour against a 500K/day cap. This layer costs disk and nothing
 * else: raw text, FTS5 keyword index, time-range queries, no AI in the read path.
 *
 * SESSIONS, NOT SAMPLES. One row covers a continuous stretch on the same
 * content, with started_at/ended_at. An unchanged screen extends the row rather
 * than inserting another — which is why the measured 33% byte-identical repeats
 * cost nothing here. It also means rows carry a duration, so "what was I doing"
 * can say how long, not just what.
 */

import type Database from "better-sqlite3";

export function initTimelineSchema(db: Database.Database): void {
	db.exec(`
		-- Reason: the worker's checkpoint (last_timeline_uia_id) lives here.
		-- Created by the old embedding schema until plans/08 removed it.
		CREATE TABLE IF NOT EXISTS meta (
			key   TEXT PRIMARY KEY,
			value TEXT NOT NULL
		);

		CREATE TABLE IF NOT EXISTS timeline (
			id            INTEGER PRIMARY KEY AUTOINCREMENT,
			started_at    DATETIME NOT NULL,
			ended_at      DATETIME NOT NULL,
			app           TEXT NOT NULL,
			window        TEXT,
			url           TEXT,
			text          TEXT,
			content_hash  TEXT NOT NULL,
			source_uia_id INTEGER
		);

		CREATE INDEX IF NOT EXISTS idx_timeline_started ON timeline(started_at);
		CREATE INDEX IF NOT EXISTS idx_timeline_ended   ON timeline(ended_at);
		CREATE INDEX IF NOT EXISTS idx_timeline_app     ON timeline(app);

		-- Reason: external-content FTS5 — the index points at the timeline table
		-- rather than duplicating its text, so the words are searchable without
		-- paying for a second copy of every page the user read.
		CREATE VIRTUAL TABLE IF NOT EXISTS timeline_fts USING fts5(
			app, window, url, text,
			content='timeline',
			content_rowid='id',
			tokenize='porter unicode61'
		);

		CREATE TRIGGER IF NOT EXISTS timeline_ai AFTER INSERT ON timeline BEGIN
			INSERT INTO timeline_fts(rowid, app, window, url, text)
			VALUES (new.id, new.app, new.window, new.url, new.text);
		END;

		CREATE TRIGGER IF NOT EXISTS timeline_ad AFTER DELETE ON timeline BEGIN
			INSERT INTO timeline_fts(timeline_fts, rowid, app, window, url, text)
			VALUES ('delete', old.id, old.app, old.window, old.url, old.text);
		END;

		CREATE TRIGGER IF NOT EXISTS timeline_au AFTER UPDATE ON timeline BEGIN
			INSERT INTO timeline_fts(timeline_fts, rowid, app, window, url, text)
			VALUES ('delete', old.id, old.app, old.window, old.url, old.text);
			INSERT INTO timeline_fts(rowid, app, window, url, text)
			VALUES (new.id, new.app, new.window, new.url, new.text);
		END;

		-- Reason: learned navigation chrome, per app. See boilerplate.ts.
		CREATE TABLE IF NOT EXISTS timeline_line_stats (
			app              TEXT NOT NULL,
			line_hash        TEXT NOT NULL,
			distinct_windows INTEGER NOT NULL DEFAULT 1,
			last_window_hash TEXT,
			PRIMARY KEY (app, line_hash)
		);
	`);
}
