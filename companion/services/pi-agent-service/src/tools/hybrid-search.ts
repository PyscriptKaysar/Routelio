/**
 * Hybrid search module — combines vector (cosine) and keyword (BM25) search.
 *
 * Reason: Neither vector-only nor keyword-only search is ideal:
 * - Vector search finds semantically related content ("GitHub page" → "Budgets" tab with github.com)
 * - Keyword search finds exact matches ("error ENOENT" → exact error text)
 *
 * Following OpenClaw's hybrid search pattern:
 * - Run both searches in parallel
 * - Merge results by chunk ID, weighted: 0.7 * vector + 0.3 * keyword
 * - Graceful degradation: if one path fails, the other still works
 *
 * Scores are min-max normalized within each result set before merging,
 * so both vector and keyword scores are in [0, 1] range.
 */

import { getReadonlyDb } from "../db.js";
import { embedTexts, blobToVector, EMBEDDING_MODEL } from "../embed.js";
import { EMBEDDING_DIMENSIONS } from "../schema.js";

// Reason: 0.7 vector + 0.3 keyword gives semantic search priority while
// still boosting exact keyword matches. These weights are from OpenClaw's
// production-tested hybrid search.
const VECTOR_WEIGHT = 0.7;
const KEYWORD_WEIGHT = 0.3;

export interface SearchResult {
	chunkId: string;
	text: string;
	windowName: string;
	appName: string;
	score: number;
	/** Which search path found this result */
	source: "vector" | "keyword" | "hybrid";
	/** Vector similarity score (raw, before weighting) */
	vectorScore?: number;
	/** BM25 score (raw, before weighting) */
	keywordScore?: number;
	/** ISO timestamp from content_chunks */
	createdAt: string;
}

export interface SearchOptions {
	/** Max results to return (default: 10) */
	limit?: number;
	/** Filter by app name (optional) */
	appName?: string;
	/** Filter by time — SQLite datetime modifier (e.g., "-1 hours") */
	timeModifier?: string;
}

/**
 * Run a hybrid search: vector + keyword, merged and ranked.
 * Gracefully degrades if vector search fails (e.g., API error, no extension).
 */
export async function searchHybrid(
	query: string,
	options: SearchOptions = {},
): Promise<SearchResult[]> {
	const limit = options.limit ?? 10;
	// Reason: Fetch more candidates from each path than the final limit,
	// because merging may de-duplicate or re-rank results.
	const candidateLimit = Math.max(limit * 3, 30);

	// Run both searches — vector may fail (no API key, extension not loaded)
	const [vectorResults, keywordResults] = await Promise.all([
		searchVector(query, candidateLimit, options).catch((err) => {
			console.error("[hybrid-search] Vector search failed, falling back to keyword only:", err);
			return [] as ScoredChunk[];
		}),
		searchKeyword(query, candidateLimit, options).catch((err) => {
			console.error("[hybrid-search] Keyword search failed:", err);
			return [] as ScoredChunk[];
		}),
	]);

	if (vectorResults.length === 0 && keywordResults.length === 0) {
		return [];
	}

	// Reason: Normalize scores to [0, 1] range within each result set.
	// This makes the weighted merge fair — raw BM25 scores and cosine
	// distances are on different scales.
	const normalizedVector = normalizeScores(vectorResults);
	const normalizedKeyword = normalizeScores(keywordResults);

	// Reason: Merge by chunk ID. If a chunk appears in both results,
	// combine its scores. If only in one, the other weight is zero.
	const merged = new Map<string, MergedChunk>();

	for (const chunk of normalizedVector) {
		merged.set(chunk.chunkId, {
			...chunk,
			vectorScore: chunk.score,
			keywordScore: 0,
			finalScore: chunk.score * VECTOR_WEIGHT,
			source: "vector",
		});
	}

	for (const chunk of normalizedKeyword) {
		const existing = merged.get(chunk.chunkId);
		if (existing) {
			existing.keywordScore = chunk.score;
			existing.finalScore =
				existing.vectorScore * VECTOR_WEIGHT +
				chunk.score * KEYWORD_WEIGHT;
			existing.source = "hybrid";
		} else {
			merged.set(chunk.chunkId, {
				...chunk,
				vectorScore: 0,
				keywordScore: chunk.score,
				finalScore: chunk.score * KEYWORD_WEIGHT,
				source: "keyword",
			});
		}
	}

	// Sort by final score descending, take top N
	const ranked = [...merged.values()]
		.sort((a, b) => b.finalScore - a.finalScore)
		.slice(0, limit);

	return ranked.map((r) => ({
		chunkId: r.chunkId,
		text: r.text,
		windowName: r.windowName,
		appName: r.appName,
		score: r.finalScore,
		source: r.source,
		vectorScore: r.vectorScore,
		keywordScore: r.keywordScore,
		createdAt: r.createdAt,
	}));
}

// ─── Internal types ───

interface ScoredChunk {
	chunkId: string;
	text: string;
	windowName: string;
	appName: string;
	score: number;
	createdAt: string;
}

interface MergedChunk extends ScoredChunk {
	vectorScore: number;
	keywordScore: number;
	finalScore: number;
	source: "vector" | "keyword" | "hybrid";
}

// ─── Vector search ───

/**
 * Embed the query, then KNN search chunks_vec for nearest neighbors.
 * Returns results with cosine similarity scores (higher = more similar).
 */
async function searchVector(
	query: string,
	limit: number,
	options: SearchOptions,
): Promise<ScoredChunk[]> {
	const apiKey = process.env.OPENAI_API_KEY;
	if (!apiKey) throw new Error("OPENAI_API_KEY not set");

	// Embed the query text
	const { embeddings } = await embedTexts([query], apiKey);
	const queryEmbedding = embeddings[0];

	// Reason: Convert to Float32Array blob for sqlite-vec MATCH query.
	const queryBlob = Buffer.from(new Float32Array(queryEmbedding).buffer);

	const db = getReadonlyDb();
	try {
		// Reason: sqlite-vec vec0 KNN query pattern:
		// SELECT id, distance FROM chunks_vec WHERE embedding MATCH ? AND k = ?
		// The distance is cosine distance when distance_metric=cosine.
		// Lower distance = more similar. We convert to similarity = 1 - distance.
		//
		// Then join to content_chunks for text and metadata.
		let sql = `
			SELECT
				cv.id AS chunk_id,
				cv.distance,
				cc.text,
				cc.window_name,
				cc.app_name,
				cc.created_at
			FROM chunks_vec cv
			JOIN content_chunks cc ON cc.id = cv.id
			WHERE cv.embedding MATCH ?
			  AND cv.k = ?
		`;
		const params: unknown[] = [queryBlob, limit];

		if (options.appName) {
			sql += " AND cc.app_name = ?";
			params.push(options.appName);
		}

		if (options.timeModifier) {
			const timeFilter =
				options.timeModifier === "start of day"
					? "datetime('now', 'start of day')"
					: `datetime('now', '${options.timeModifier}')`;
			sql += ` AND cc.created_at >= ${timeFilter}`;
		}

		const rows = db.prepare(sql).all(...params) as Array<{
			chunk_id: string;
			distance: number;
			text: string;
			window_name: string;
			app_name: string;
			created_at: string;
		}>;

		// Reason: Convert cosine distance to similarity score.
		// Cosine distance range [0, 2], similarity = 1 - distance, so range [-1, 1].
		// For normalized embeddings, similarity is typically in [0, 1].
		return rows.map((row) => ({
			chunkId: row.chunk_id,
			text: row.text,
			windowName: row.window_name ?? "",
			appName: row.app_name ?? "",
			score: 1 - row.distance,
			createdAt: row.created_at,
		}));
	} finally {
		db.close();
	}
}

// ─── Keyword search ───

/**
 * BM25 keyword search over chunks_fts.
 * Returns results with BM25 relevance scores (lower = more relevant in FTS5,
 * so we negate to make higher = better).
 */
function searchKeyword(
	query: string,
	limit: number,
	options: SearchOptions,
): Promise<ScoredChunk[]> {
	const db = getReadonlyDb();
	try {
		// Reason: Sanitize query for FTS5 — avoid syntax errors on special chars.
		// Wrap each word in double quotes to treat as literal terms.
		// FTS5 implicit AND between terms means all words must appear.
		const sanitizedQuery = sanitizeFtsQuery(query);
		if (!sanitizedQuery) return Promise.resolve([]);

		let sql = `
			SELECT
				chunks_fts.id AS chunk_id,
				rank AS bm25_rank,
				chunks_fts.text,
				chunks_fts.window_name,
				chunks_fts.app_name,
				cc.created_at
			FROM chunks_fts
			JOIN content_chunks cc ON cc.id = chunks_fts.id
			WHERE chunks_fts MATCH ?
		`;
		const params: unknown[] = [sanitizedQuery];

		if (options.appName) {
			sql += " AND chunks_fts.app_name = ?";
			params.push(options.appName);
		}

		if (options.timeModifier) {
			const timeFilter =
				options.timeModifier === "start of day"
					? "datetime('now', 'start of day')"
					: `datetime('now', '${options.timeModifier}')`;
			sql += ` AND cc.created_at >= ${timeFilter}`;
		}

		sql += " ORDER BY rank LIMIT ?";
		params.push(limit);

		const rows = db.prepare(sql).all(...params) as Array<{
			chunk_id: string;
			bm25_rank: number;
			text: string;
			window_name: string;
			app_name: string;
			created_at: string;
		}>;

		// Reason: FTS5 rank is negative (lower = more relevant).
		// Negate to make higher = better, matching vector score convention.
		return Promise.resolve(
			rows.map((row) => ({
				chunkId: row.chunk_id,
				text: row.text,
				windowName: row.window_name ?? "",
				appName: row.app_name ?? "",
				score: -row.bm25_rank,
				createdAt: row.created_at,
			})),
		);
	} finally {
		db.close();
	}
}

// ─── Utils ───

/**
 * Sanitize a user query for FTS5 MATCH syntax.
 * Wraps each word in quotes to avoid syntax errors from special characters.
 *
 * Reason: FTS5 has special syntax chars (AND, OR, NOT, *, ^, NEAR, etc.)
 * that can cause parse errors if the user types them literally.
 * Quoting each term makes them all literal prefix-free searches.
 */
function sanitizeFtsQuery(query: string): string {
	const words = query
		.replace(/[^\w\s]/g, " ") // strip non-word chars
		.split(/\s+/)
		.filter((w) => w.length > 0);

	if (words.length === 0) return "";

	// Reason: Join with space (implicit AND in FTS5) — all words must match.
	// Use double quotes around each word for literal matching.
	return words.map((w) => `"${w}"`).join(" ");
}

/**
 * Min-max normalize scores to [0, 1] range.
 * If all scores are the same, all get normalized to 1.0.
 *
 * Reason: Raw BM25 and cosine similarity scores are on different scales.
 * Normalizing ensures the weighted merge is fair.
 * Following OpenClaw's normalization approach.
 */
function normalizeScores(chunks: ScoredChunk[]): ScoredChunk[] {
	if (chunks.length === 0) return [];
	if (chunks.length === 1) return [{ ...chunks[0], score: 1.0 }];

	const scores = chunks.map((c) => c.score);
	const min = Math.min(...scores);
	const max = Math.max(...scores);
	const range = max - min;

	if (range === 0) {
		// Reason: All scores identical — assign equal weight (1.0).
		return chunks.map((c) => ({ ...c, score: 1.0 }));
	}

	return chunks.map((c) => ({
		...c,
		score: (c.score - min) / range,
	}));
}
