/**
 * Shared writable database connection.
 *
 * Reason: the timeline worker and startup schema setup both write to the
 * engine's SQLite file; one helper keeps the open options (and WAL) the same
 * everywhere. Read-only tools open their own connections.
 */

import Database from "better-sqlite3";
import { getDbPath } from "./tools/db-path.js";

/**
 * Get a writable database connection.
 * Each call returns a new connection — caller must close it.
 *
 * Reason: WAL mode allows concurrent reads while one writer operates.
 * The Rust engine already sets WAL on db creation, but we ensure it here too.
 */
export function getWritableDb(): Database.Database {
	const db = new Database(getDbPath(), {
		readonly: false,
		fileMustExist: true,
	});
	db.pragma("journal_mode = WAL");
	return db;
}
