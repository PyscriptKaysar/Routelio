/**
 * Schema initialization for Phase 2b embedding tables.
 *
 * Reason: The Rust engine manages core tables (frames, ocr_text, uia_trees,
 * frame_context). The embedding tables are managed from Node.js because
 * only the agent service needs them — no Rust code touches embeddings.
 *
 * Tables created:
 * - meta: key-value store for tracking state (last processed ID, etc.)
 * - content_chunks: stores chunked text from UIA trees with metadata
 * - chunks_vec: sqlite-vec vec0 virtual table for vector KNN search
 * - chunks_fts: FTS5 virtual table for BM25 keyword search
 * - embedding_cache: dedup cache keyed by (model, text_hash)
 *
 * Following OpenClaw's pattern: separate vec0 table joined by chunk ID,
 * FTS5 for keyword search, embedding cache for dedup.
 */

import type Database from "better-sqlite3";

// Reason: 1536 dimensions = OpenAI text-embedding-3-small output size.
// If we switch models later, the cache handles it (keyed by model name).
const EMBEDDING_DIMENSIONS = 1536;

/**
 * Initialize all embedding-related tables if they don't exist.
 * Safe to call on every startup — all statements use IF NOT EXISTS.
 */
export function initEmbeddingSchema(db: Database.Database): void {
	// Reason: Run all schema creation in a transaction for atomicity.
	db.exec(`
		-- Key-value store for worker state (e.g., last processed UIA tree ID).
		-- Following OpenClaw's 'meta' table pattern.
		CREATE TABLE IF NOT EXISTS meta (
			key TEXT PRIMARY KEY,
			value TEXT NOT NULL
		);

		-- Chunked text extracted from UIA trees, one row per chunk.
		-- Each UIA tree produces multiple chunks (~400 tokens each, 80 overlap).
		CREATE TABLE IF NOT EXISTS content_chunks (
			id TEXT PRIMARY KEY,
			uia_tree_id INTEGER NOT NULL,
			window_name TEXT,
			app_name TEXT,
			chunk_index INTEGER NOT NULL,
			text_hash TEXT NOT NULL,
			model TEXT NOT NULL,
			text TEXT NOT NULL,
			token_count INTEGER NOT NULL,
			created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
			FOREIGN KEY (uia_tree_id) REFERENCES uia_trees(id)
		);

		CREATE INDEX IF NOT EXISTS idx_content_chunks_tree
			ON content_chunks(uia_tree_id);
		CREATE INDEX IF NOT EXISTS idx_content_chunks_hash
			ON content_chunks(text_hash);
		CREATE INDEX IF NOT EXISTS idx_content_chunks_created
			ON content_chunks(created_at);
	`);

	// Reason: FTS5 virtual table for BM25 keyword search over chunk text.
	// UNINDEXED columns are stored but not searchable — used for joins/filtering.
	// Following OpenClaw's chunks_fts pattern.
	db.exec(`
		CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
			text,
			id UNINDEXED,
			window_name UNINDEXED,
			app_name UNINDEXED
		);
	`);

	// Reason: vec0 virtual table for KNN vector search.
	// Uses cosine distance metric (best for text embeddings).
	// Text primary key matches content_chunks.id for joins.
	// Following sqlite-vec docs: distance_metric=cosine enables
	// MATCH queries with cosine similarity instead of L2 distance.
	db.exec(`
		CREATE VIRTUAL TABLE IF NOT EXISTS chunks_vec USING vec0(
			id TEXT PRIMARY KEY,
			embedding float[${EMBEDDING_DIMENSIONS}] distance_metric=cosine
		);
	`);

	// Reason: Embedding cache avoids re-embedding unchanged text.
	// Keyed by (model, text_hash) — if we switch models, old cache
	// entries don't collide. Following OpenClaw's embedding_cache pattern.
	db.exec(`
		CREATE TABLE IF NOT EXISTS embedding_cache (
			model TEXT NOT NULL,
			text_hash TEXT NOT NULL,
			embedding BLOB NOT NULL,
			dims INTEGER NOT NULL,
			created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
			PRIMARY KEY (model, text_hash)
		);
	`);

	console.error("[pi-agent-service] Embedding schema initialized.");
}

export { EMBEDDING_DIMENSIONS };
