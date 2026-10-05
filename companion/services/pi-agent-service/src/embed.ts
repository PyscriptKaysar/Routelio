/**
 * OpenAI embeddings API client.
 *
 * Reason: We use OpenAI text-embedding-3-small for semantic search embeddings.
 * Raw fetch() instead of an SDK to avoid adding another heavy dependency.
 * Cost: $0.02 per 1M tokens — negligible with our dedup cache.
 *
 * Following OpenClaw's pattern: batch embed, L2-normalize, retry with backoff.
 */

// Reason: text-embedding-3-small produces 1536-dim vectors.
// Good balance of quality vs cost ($0.02/1M tokens).
export const EMBEDDING_MODEL = "text-embedding-3-small";

// Reason: OpenAI's embeddings endpoint has hard per-request limits:
// 300k tokens total, 2048 inputs, and 8192 tokens per single input.
// A cycle's worth of UIA-tree chunks easily exceeds 300k tokens, so we split
// into conservative sub-batches (safe margins) and embed them sequentially.
const MAX_TOKENS_PER_REQUEST = 250_000;
const MAX_INPUTS_PER_REQUEST = 1000;
const MAX_TOKENS_PER_INPUT = 7000;
const CHARS_PER_TOKEN = 4;

// Reason: Cheap ~4-chars-per-token heuristic. The 250k budget (vs 300k hard
// cap) absorbs any estimation error, so we never need an exact tokenizer here.
function estimateTokenCount(text: string): number {
	return Math.ceil(text.length / CHARS_PER_TOKEN);
}

/**
 * Embed one or more text strings, returning one normalized vector per input
 * in the SAME order as the input.
 *
 * Reason: Splits the inputs into sub-batches that respect OpenAI's per-request
 * limits (see constants above), embeds each sub-batch sequentially, and
 * concatenates the results. Callers get the exact same contract as before —
 * this is what keeps a full cycle of UIA-tree chunks from 400-ing on the
 * 300k-token-per-request cap.
 */
export async function embedTexts(
	texts: string[],
	apiKey: string,
): Promise<{ embeddings: number[][]; totalTokens: number }> {
	if (texts.length === 0) return { embeddings: [], totalTokens: 0 };

	const allEmbeddings: number[][] = [];
	let totalTokens = 0;

	let batch: string[] = [];
	let batchTokens = 0;

	// Reason: Send the accumulated sub-batch, appending its results in order.
	const flush = async (): Promise<void> => {
		if (batch.length === 0) return;
		const result = await embedBatch(batch, apiKey);
		allEmbeddings.push(...result.embeddings);
		totalTokens += result.totalTokens;
		batch = [];
		batchTokens = 0;
	};

	for (const original of texts) {
		// Reason: Defensive — keep any single input under the per-item token cap.
		// Never expected to trigger with ~400-token chunks; pure safety.
		const maxChars = MAX_TOKENS_PER_INPUT * CHARS_PER_TOKEN;
		const text =
			original.length > maxChars ? original.slice(0, maxChars) : original;
		const tokens = estimateTokenCount(text);

		// Reason: Flush before adding if this text would push the current
		// sub-batch over either limit (token budget or input count).
		if (
			batch.length > 0 &&
			(batchTokens + tokens > MAX_TOKENS_PER_REQUEST ||
				batch.length >= MAX_INPUTS_PER_REQUEST)
		) {
			await flush();
		}

		batch.push(text);
		batchTokens += tokens;
	}

	await flush();

	return { embeddings: allEmbeddings, totalTokens };
}

/**
 * Embed a single sub-batch in one API call (already sized to fit OpenAI limits).
 * Returns normalized vectors in input order. Retries 429/5xx with backoff.
 */
async function embedBatch(
	texts: string[],
	apiKey: string,
): Promise<{ embeddings: number[][]; totalTokens: number }> {
	let lastError: Error | null = null;

	// Reason: Retry with exponential backoff for rate limits (429) and
	// transient server errors (5xx). Following OpenClaw's retry pattern.
	for (let attempt = 0; attempt < 3; attempt++) {
		try {
			const response = await fetch("https://api.openai.com/v1/embeddings", {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					Authorization: `Bearer ${apiKey}`,
				},
				body: JSON.stringify({
					model: EMBEDDING_MODEL,
					input: texts,
				}),
			});

			if (response.status === 429 || response.status >= 500) {
				// Reason: Back off exponentially: 500ms, 2s, 8s
				const backoff = 500 * 4 ** attempt;
				console.error(
					`[embed] Rate limited or server error (${response.status}), retrying in ${backoff}ms...`,
				);
				await sleep(backoff);
				lastError = new Error(`HTTP ${response.status}`);
				continue;
			}

			if (!response.ok) {
				const body = await response.text().catch(() => "");
				throw new Error(
					`OpenAI embeddings API error ${response.status}: ${body}`,
				);
			}

			const data = (await response.json()) as {
				data: Array<{ embedding: number[]; index: number }>;
				usage: { total_tokens: number };
			};

			// Reason: API may return embeddings in different order than input.
			// Sort by index to match our input order.
			const sorted = data.data.sort((a, b) => a.index - b.index);

			// Reason: L2-normalize embeddings before storage.
			// Following OpenClaw's sanitizeAndNormalizeEmbedding pattern.
			// Normalized vectors make cosine distance equivalent to dot product distance.
			const embeddings = sorted.map((d) => normalizeEmbedding(d.embedding));

			return {
				embeddings,
				totalTokens: data.usage.total_tokens,
			};
		} catch (err) {
			lastError = err instanceof Error ? err : new Error(String(err));
			if (attempt < 2) {
				const backoff = 500 * 4 ** attempt;
				await sleep(backoff);
			}
		}
	}

	throw lastError ?? new Error("embedBatch failed after 3 attempts");
}

/**
 * L2-normalize a vector (unit length).
 *
 * Reason: Normalizing ensures cosine distance works correctly.
 * OpenAI embeddings are already roughly normalized, but this guarantees it.
 * Following OpenClaw's sanitizeAndNormalizeEmbedding pattern.
 */
function normalizeEmbedding(vec: number[]): number[] {
	const magnitude = Math.sqrt(vec.reduce((sum, v) => sum + v * v, 0));
	if (magnitude === 0) return vec;
	return vec.map((v) => v / magnitude);
}

/**
 * Convert a float array to a Buffer for sqlite-vec storage.
 *
 * Reason: sqlite-vec expects embeddings as raw Float32Array binary blobs.
 * Following OpenClaw's vectorToBlob pattern.
 */
export function vectorToBlob(embedding: number[]): Buffer {
	return Buffer.from(new Float32Array(embedding).buffer);
}

/**
 * Convert a sqlite-vec BLOB back to a float array.
 */
export function blobToVector(blob: Buffer): number[] {
	return Array.from(new Float32Array(blob.buffer, blob.byteOffset, blob.byteLength / 4));
}

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}
