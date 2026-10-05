/**
 * Background embedding worker for Phase 2b semantic search.
 *
 * Reason: Runs as a setInterval loop in the agent process, polling for
 * new UIA tree captures and embedding their text content. This decouples
 * embedding from the capture pipeline — the Rust engine writes trees,
 * this worker reads and embeds them asynchronously.
 *
 * Flow:
 * 1. Poll uia_trees for rows with id > lastProcessedId (from meta table)
 * 2. For each tree: extract text → chunk (~400 tokens, 80 overlap)
 * 3. Check embedding_cache for each chunk's text_hash
 * 4. Batch-embed all cache misses via OpenAI API
 * 5. Insert into content_chunks, chunks_vec, chunks_fts, embedding_cache
 * 6. Update lastProcessedId in meta
 *
 * Cost guard: Tracks daily token usage, stops embedding when cap reached.
 * Following OpenClaw's embedding worker patterns.
 *
 * ---------------------------------------------------------------------------
 * RAW-TREE EMBEDDING IS OFF BY DEFAULT (Sept 2026). See plans/05-memory-timeline.md
 *
 * Measured on 40 minutes of real use: embedding raw UIA trees costs ~13.2M
 * tokens/hour, against a 500K daily cap — the budget lasts 2.4 minutes, and it
 * would run ~$50/month/user. One VS Code capture (2.75 MB) alone produced
 * 549,528 tokens and stalled this worker at tree 3 of 370 for weeks, silently.
 *
 * Raw screen content is not embeddable at this volume, and Screenpipe — whose
 * whole product is screen memory — doesn't embed screen content either. The
 * expensive layer belongs on COMPRESSED data (periodic summaries, Tier 2), not
 * raw captures.
 *
 * The machinery below is kept intact for that: flip EMBED_RAW_TREES=1 to
 * re-enable the raw path (for experiments only), and Tier 2 will reuse the
 * chunk/embed/cache pipeline with summaries as its source.
 * ---------------------------------------------------------------------------
 */

import { getWritableDb } from "./db.js";
import { extractTextFromTree, chunkText, estimateTokens, hashText } from "./extract-chunks.js";
import { embedTexts, vectorToBlob, EMBEDDING_MODEL } from "./embed.js";
import type Database from "better-sqlite3";

// Reason: 10s interval balances freshness vs CPU/API cost.
// New UIA trees appear every 2-7s, so we'll pick up 1-5 new trees per cycle.
const POLL_INTERVAL_MS = 10_000;

// Reason: Default daily cap of 500K tokens ≈ $0.01/day at text-embedding-3-small prices.
// Can be overridden via EMBEDDING_DAILY_TOKEN_CAP env var.
const DEFAULT_DAILY_TOKEN_CAP = 500_000;

// Reason: raw-tree embedding is off unless explicitly switched on. See the
// header — it is ~1000x over budget and stalls the worker. Not deleted, because
// Tier 2 reuses this pipeline with summaries as the source.
const EMBED_RAW_TREES = process.env.EMBED_RAW_TREES === "1";

// Reason: Track state across poll cycles without re-querying every time.
let lastProcessedId = 0;
let workerTimer: ReturnType<typeof setInterval> | null = null;
let isProcessing = false; // prevent overlapping poll cycles
let cappedLogged = false; // Reason: log the stall once, not every 10s

// Reason: this worker failed silently for weeks — stalled at tree 3 of 370 with
// no log, no surface, nothing. Anything that can stop working must be able to
// say so. Exposed over HTTP at GET /memory/status.
interface WorkerStatus {
	rawTreeEmbeddingEnabled: boolean;
	running: boolean;
	lastProcessedUiaId: number;
	pendingTrees: number;
	tokensUsedToday: number;
	dailyTokenCap: number;
	cappedOut: boolean;
	lastCycleAt: string | null;
	lastError: string | null;
	note: string;
}

const status: WorkerStatus = {
	rawTreeEmbeddingEnabled: EMBED_RAW_TREES,
	running: false,
	lastProcessedUiaId: 0,
	pendingTrees: 0,
	tokensUsedToday: 0,
	dailyTokenCap: 0,
	cappedOut: false,
	lastCycleAt: null,
	lastError: null,
	note: "",
};

/** Live worker state, for the HTTP status endpoint and the UI. */
export function getEmbeddingWorkerStatus(): WorkerStatus {
	const db = getWritableDb();
	try {
		const cap =
			Number.parseInt(process.env.EMBEDDING_DAILY_TOKEN_CAP ?? "", 10) ||
			DEFAULT_DAILY_TOKEN_CAP;
		const used = (
			db
				.prepare(
					`SELECT COALESCE(SUM(token_count), 0) AS total FROM content_chunks
					 WHERE created_at >= date('now')`,
				)
				.get() as { total: number }
		).total;
		const pending = (
			db
				.prepare("SELECT COUNT(*) AS n FROM uia_trees WHERE id > ?")
				.get(lastProcessedId) as { n: number }
		).n;
		return {
			...status,
			lastProcessedUiaId: lastProcessedId,
			pendingTrees: pending,
			tokensUsedToday: used,
			dailyTokenCap: cap,
			cappedOut: used >= cap,
			note: EMBED_RAW_TREES
				? "Raw-tree embedding is ON. This is ~1000x over budget — see plans/05-memory-timeline.md."
				: "Raw-tree embedding is OFF by design. Memory is served by the timeline, not embeddings.",
		};
	} catch (err) {
		return { ...status, lastError: err instanceof Error ? err.message : String(err) };
	} finally {
		db.close();
	}
}

/**
 * Start the background embedding worker.
 * Call once on startup after schema is initialized.
 */
export function startEmbeddingWorker(): void {
	if (workerTimer) return;

	// Reason: Load last processed ID from meta table on startup
	// so we don't re-process trees from previous sessions.
	const db = getWritableDb();
	try {
		const row = db
			.prepare("SELECT value FROM meta WHERE key = 'last_embedded_uia_id'")
			.get() as { value: string } | undefined;
		lastProcessedId = row ? Number.parseInt(row.value, 10) : 0;
	} finally {
		db.close();
	}

	if (!EMBED_RAW_TREES) {
		// Reason: loud and explicit. The previous failure mode was silence —
		// this worker stalled at tree 3 of 370 and said nothing for weeks.
		status.running = false;
		status.note = "raw-tree embedding disabled";
		console.error(
			[
				"[embedding-worker] NOT STARTED - raw-tree embedding is disabled by design.",
				"  Why: raw UIA trees cost ~13.2M tokens/hour against a 500K/day cap",
				"       (measured 20 Sept 2026). One VS Code capture = 549,528 tokens alone.",
				`  Checkpoint: last_embedded_uia_id=${lastProcessedId} - it will not advance.`,
				"  Memory is served by the timeline instead - see plans/05-memory-timeline.md.",
				"  Override for experiments only: EMBED_RAW_TREES=1",
			].join("\n"),
		);
		return;
	}

	status.running = true;
	console.error(
		[
			"[embedding-worker] Started with RAW-TREE EMBEDDING ON (EMBED_RAW_TREES=1).",
			"  WARNING: this path is ~1000x over budget and will stall within minutes.",
			`  Polling every ${POLL_INTERVAL_MS / 1000}s. Last processed ID: ${lastProcessedId}`,
		].join("\n"),
	);
	// Reason: Run first cycle immediately (after a short delay for startup),
	// then continue on interval.
	setTimeout(() => processNewTrees(), 3000);

	workerTimer = setInterval(() => processNewTrees(), POLL_INTERVAL_MS);
	workerTimer.unref(); // Don't keep process alive just for this
}

/**
 * Stop the embedding worker. Called on shutdown.
 */
export function stopEmbeddingWorker(): void {
	if (workerTimer) {
		clearInterval(workerTimer);
		workerTimer = null;
	}
}

/**
 * Process new UIA trees since last processed ID.
 * This is the main worker loop body.
 */
async function processNewTrees(): Promise<void> {
	// Reason: Prevent overlapping cycles if a previous one is still running
	// (e.g., slow API call). Next interval will pick up where we left off.
	if (isProcessing) return;
	isProcessing = true;

	const apiKey = process.env.OPENAI_API_KEY;
	if (!apiKey) {
		isProcessing = false;
		return;
	}

	const db = getWritableDb();
	try {
		// Reason: Check daily token cap before doing any work.
		const dailyCap =
			Number.parseInt(process.env.EMBEDDING_DAILY_TOKEN_CAP ?? "", 10) ||
			DEFAULT_DAILY_TOKEN_CAP;

		const usageRow = db
			.prepare(
				`SELECT COALESCE(SUM(token_count), 0) as total
				 FROM content_chunks
				 WHERE created_at >= date('now')`,
			)
			.get() as { total: number };

		if (usageRow.total >= dailyCap) {
			// Reason: this is the exact condition that killed memory silently for
			// weeks. Record it in status, and log it once per cycle-run rather than
			// swallowing it.
			status.cappedOut = true;
			status.lastError = `daily token cap reached (${usageRow.total}/${dailyCap}) — stalled at uia_tree id ${lastProcessedId}`;
			if (!cappedLogged) {
				cappedLogged = true;
				console.error(
					`[embedding-worker] STALLED: daily token cap reached ` +
						`(${usageRow.total}/${dailyCap} tokens). Stopped at uia_tree id=${lastProcessedId}. ` +
						`Nothing further will be embedded today.`,
				);
			}
			isProcessing = false;
			return;
		}
		cappedLogged = false;

		// Reason: Fetch new UIA trees since our last checkpoint.
		// Limit to 8 per cycle so a failed cycle wastes little work and the
			// checkpoint advances smoothly (embed.ts sub-batches within a cycle).
		const trees = db
			.prepare(
				`SELECT id, timestamp, window_name, app_name, tree_json
				 FROM uia_trees
				 WHERE id > ?
				 ORDER BY id ASC
				 LIMIT 8`,
			)
			.all(lastProcessedId) as Array<{
			id: number;
			timestamp: string;
			window_name: string;
			app_name: string;
			tree_json: string;
		}>;

		if (trees.length === 0) {
			isProcessing = false;
			return;
		}

		// Reason: Collect all chunks that need embedding across all trees.
		// Then batch-embed in one API call for efficiency.
		interface PendingChunk {
			chunkId: string;
			treeId: number;
			windowName: string;
			appName: string;
			chunkIndex: number;
			text: string;
			textHash: string;
			tokenCount: number;
			cachedEmbedding: Buffer | null;
		}

		const pendingChunks: PendingChunk[] = [];
		const textsToEmbed: string[] = [];
		const textsToEmbedIndices: number[] = []; // maps into pendingChunks

		for (const tree of trees) {
			const fullText = extractTextFromTree(
				tree.tree_json,
				tree.window_name ?? "",
				tree.app_name ?? "",
			);

			if (!fullText) continue;

			const chunks = chunkText(fullText);

			for (const chunk of chunks) {
				// Reason: Chunk ID uniquely identifies this chunk for dedup.
				// Following OpenClaw's pattern: hash of source+position+content+model.
				const chunkId = hashText(
					`${tree.id}:${chunk.index}:${chunk.textHash}:${EMBEDDING_MODEL}`,
				);

				// Check if chunk already exists (skip if processed before)
				const existing = db
					.prepare("SELECT 1 FROM content_chunks WHERE id = ?")
					.get(chunkId);
				if (existing) continue;

				// Check embedding cache for this text+model combination
				const cached = db
					.prepare(
						`SELECT embedding FROM embedding_cache
						 WHERE model = ? AND text_hash = ?`,
					)
					.get(EMBEDDING_MODEL, chunk.textHash) as
					| { embedding: Buffer }
					| undefined;

				const tokenCount = estimateTokens(chunk.text);

				const pendingIndex = pendingChunks.length;
				pendingChunks.push({
					chunkId,
					treeId: tree.id,
					windowName: tree.window_name ?? "",
					appName: tree.app_name ?? "",
					chunkIndex: chunk.index,
					text: chunk.text,
					textHash: chunk.textHash,
					tokenCount,
					cachedEmbedding: cached?.embedding ?? null,
				});

				if (!cached) {
					textsToEmbed.push(chunk.text);
					textsToEmbedIndices.push(pendingIndex);
				}
			}
		}

		if (pendingChunks.length === 0) {
			// All chunks already existed — just update checkpoint
			lastProcessedId = trees[trees.length - 1].id;
			updateMeta(db, "last_embedded_uia_id", String(lastProcessedId));
			isProcessing = false;
			return;
		}

		// Reason: Batch-embed all cache misses in one API call.
		// This is cheaper and faster than individual calls.
		let newEmbeddings: number[][] = [];
		let tokensUsed = 0;

		if (textsToEmbed.length > 0) {
			try {
				const result = await embedTexts(textsToEmbed, apiKey);
				newEmbeddings = result.embeddings;
				tokensUsed = result.totalTokens;
			} catch (err) {
				console.error("[embedding-worker] Embedding API error:", err);
				isProcessing = false;
				return;
			}
		}

		// Reason: Assign new embeddings back to their pending chunks.
		// Cache misses get the API result; cache hits already have their blob.
		for (let i = 0; i < textsToEmbedIndices.length; i++) {
			const pendingIdx = textsToEmbedIndices[i];
			pendingChunks[pendingIdx].cachedEmbedding = vectorToBlob(
				newEmbeddings[i],
			);
		}

		// Reason: Insert all chunks in a single transaction for atomicity.
		// If anything fails, nothing is committed and we'll retry next cycle.
		const insertChunk = db.prepare(
			`INSERT OR IGNORE INTO content_chunks
			 (id, uia_tree_id, window_name, app_name, chunk_index, text_hash, model, text, token_count)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		);

		const insertVec = db.prepare(
			`INSERT OR IGNORE INTO chunks_vec (id, embedding)
			 VALUES (?, ?)`,
		);

		const insertFts = db.prepare(
			`INSERT OR IGNORE INTO chunks_fts (text, id, window_name, app_name)
			 VALUES (?, ?, ?, ?)`,
		);

		const insertCache = db.prepare(
			`INSERT OR REPLACE INTO embedding_cache (model, text_hash, embedding, dims)
			 VALUES (?, ?, ?, ?)`,
		);

		const txn = db.transaction(() => {
			for (const chunk of pendingChunks) {
				if (!chunk.cachedEmbedding) continue; // shouldn't happen

				insertChunk.run(
					chunk.chunkId,
					chunk.treeId,
					chunk.windowName,
					chunk.appName,
					chunk.chunkIndex,
					chunk.textHash,
					EMBEDDING_MODEL,
					chunk.text,
					chunk.tokenCount,
				);

				insertVec.run(chunk.chunkId, chunk.cachedEmbedding);

				insertFts.run(
					chunk.text,
					chunk.chunkId,
					chunk.windowName,
					chunk.appName,
				);

				// Reason: Cache the embedding for this text+model so if the same
				// content appears in another window, we don't re-embed it.
				insertCache.run(
					EMBEDDING_MODEL,
					chunk.textHash,
					chunk.cachedEmbedding,
					1536,
				);
			}
		});

		txn();

		// Update checkpoint
		lastProcessedId = trees[trees.length - 1].id;
		updateMeta(db, "last_embedded_uia_id", String(lastProcessedId));

		const cachedCount = pendingChunks.filter((c) => textsToEmbedIndices.indexOf(pendingChunks.indexOf(c)) === -1).length;
		console.error(
			`[embedding-worker] Processed ${trees.length} trees → ${pendingChunks.length} chunks (${textsToEmbed.length} embedded, ${cachedCount} cached, ${tokensUsed} tokens)`,
		);
		status.lastCycleAt = new Date().toISOString();
		status.lastError = null;
	} catch (err) {
		status.lastError = err instanceof Error ? err.message : String(err);
		console.error("[embedding-worker] Error in processing cycle:", err);
	} finally {
		db.close();
		isProcessing = false;
	}
}

/**
 * Upsert a key-value pair in the meta table.
 */
function updateMeta(db: Database.Database, key: string, value: string): void {
	db.prepare(
		"INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
	).run(key, value);
}
