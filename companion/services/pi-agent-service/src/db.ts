/**
 * Shared database helper with sqlite-vec extension loading.
 *
 * Reason: All tools and the embedding worker need SQLite access.
 * Centralizing DB creation ensures sqlite-vec is loaded consistently
 * and avoids each file doing its own `new Database()` + extension dance.
 * Tools that only read (screen, list-windows) use getReadonlyDb().
 * The embedding worker uses getWritableDb() to insert embeddings.
 *
 * sqlite-vec is loaded via better-sqlite3's loadExtension() method,
 * which makes vec0 virtual tables, vec_f32(), vec_distance_cosine(),
 * and MATCH queries available on every connection.
 */

import Database from "better-sqlite3";
import * as sqliteVec from "sqlite-vec";
import { getDbPath } from "./tools/db-path.js";

let vecExtensionLoaded = false;

/**
 * Get a readonly database connection with sqlite-vec loaded.
 * Each call returns a new connection — caller must close it.
 */
export function getReadonlyDb(): Database.Database {
	const db = new Database(getDbPath(), {
		readonly: true,
		fileMustExist: true,
	});
	loadVecExtension(db);
	return db;
}

/**
 * Get a writable database connection with sqlite-vec loaded.
 * Used by the embedding worker to insert chunks and vectors.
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
	loadVecExtension(db);
	return db;
}

/**
 * Load the sqlite-vec extension into a database connection.
 *
 * Reason: sqliteVec.load() handles both the path resolution and
 * extension loading for better-sqlite3. This makes vec0 virtual tables,
 * vec_f32(), vec_distance_cosine(), and MATCH queries available.
 */
function loadVecExtension(db: Database.Database): void {
	try {
		sqliteVec.load(db);
		if (!vecExtensionLoaded) {
			const row = db.prepare("SELECT vec_version() as v").get() as { v: string };
			console.error(`[pi-agent-service] sqlite-vec loaded: ${row.v}`);
			vecExtensionLoaded = true;
		}
	} catch (err) {
		console.error("[pi-agent-service] Failed to load sqlite-vec extension:", err);
		// Reason: Don't crash — hybrid search will fall back to keyword-only
		// if vec0 tables aren't available.
	}
}
