/**
 * Text extraction and chunking from UIA trees.
 *
 * Reason: The embedding worker needs to convert raw UIA tree JSON into
 * meaningful text chunks for embedding. We walk the tree, extract text
 * from Document nodes (full page content), window titles, and interactive
 * element names, then chunk into ~400-token pieces with 80-token overlap.
 *
 * Following OpenClaw's line-based chunking approach from internal.ts:
 * - Split into lines
 * - Accumulate until ~1600 chars (~400 tokens at ~4 chars/token)
 * - On flush, carry overlap lines from the end of the previous chunk
 */

import crypto from "node:crypto";

// Reason: Matches OpenClaw's defaults (~400 tokens * 4 chars = 1600 chars).
// Overlap ensures context isn't lost at chunk boundaries.
const MAX_CHUNK_CHARS = 1600;
const OVERLAP_CHARS = 320; // ~80 tokens * 4

/**
 * A single text chunk extracted from a UIA tree.
 */
export interface TextChunk {
	text: string;
	textHash: string; // SHA-256 of the chunk text
	index: number; // chunk position within the source
}

/**
 * Raw UIA tree node as stored in the database.
 * Properties are nested under 'attributes' (Rust serde format).
 */
interface RawUiaNode {
	attributes?: {
		role?: string;
		name?: string;
		value?: string;
		text?: string;
		[key: string]: unknown;
	};
	children?: RawUiaNode[];
}

/**
 * Extract meaningful text from a UIA tree JSON string.
 *
 * Reason: The tree contains the full page content in Document node 'text' fields,
 * button/link names, input values, and URL in Edit[Address bar] value.
 * We compose a single text block per tree that captures the semantic content.
 *
 * Format:
 *   [chrome] Budgets — Google Chrome
 *   URL: https://github.com/settings/billing/budgets
 *   Budget overview: Copilot $4.48 / $10.00 ...
 */
export function extractTextFromTree(
	treeJson: string,
	windowName: string,
	appName: string,
): string {
	let root: RawUiaNode;
	try {
		root = JSON.parse(treeJson);
	} catch {
		return "";
	}

	const lines: string[] = [];

	// Reason: First line is the window identity — helps semantic search
	// match queries like "Chrome page" or "VS Code file".
	lines.push(`[${appName}] ${windowName}`);

	// Walk tree and extract content
	walkNode(root, lines);

	return lines.join("\n").trim();
}

/**
 * Recursively walk a UIA tree node and collect meaningful text.
 * Extracts: Document text, Edit values (URLs), button/link names.
 */
function walkNode(node: RawUiaNode, lines: string[]): void {
	const attrs = node.attributes;
	if (!attrs) {
		// Walk children even if this node has no attributes
		if (node.children) {
			for (const child of node.children) {
				walkNode(child, lines);
			}
		}
		return;
	}

	const role = (attrs.role ?? "").toLowerCase();
	const name = attrs.name ?? "";
	const value = attrs.value ?? "";
	const text = attrs.text ?? "";

	// Reason: Document nodes contain the full page text — this is the richest
	// source for semantic search. The 'text' field has the full innerText.
	if (role === "document" && text) {
		if (name) lines.push(`Page: ${name}`);
		lines.push(text);
	}
	// Reason: Edit nodes with 'Address and search bar' name contain URLs.
	// URLs are semantically important (e.g., "github.com" links "Budgets" to GitHub).
	else if (role === "edit" && value && name.toLowerCase().includes("address")) {
		lines.push(`URL: ${value}`);
	}
	// Reason: Tab names help identify different open pages.
	else if (role === "tab" || role === "tabitem") {
		if (name) lines.push(`Tab: ${name}`);
	}

	// Recurse into children
	if (node.children) {
		for (const child of node.children) {
			walkNode(child, lines);
		}
	}
}

/**
 * Chunk a text string into pieces of ~400 tokens (~1600 chars) with overlap.
 *
 * Following OpenClaw's line-based chunking from chunkMarkdown():
 * - Split text into lines
 * - Accumulate lines until max chars reached
 * - On flush, carry overlap lines from previous chunk's end
 * - Each chunk gets a SHA-256 hash for dedup
 *
 * Reason: Chunking with overlap ensures semantic search finds the right
 * paragraph, not just "this window had something." A 2000-token page
 * about GitHub billing + Copilot usage has different topics; chunking
 * lets the model match on specific sections.
 */
export function chunkText(fullText: string): TextChunk[] {
	if (!fullText.trim()) return [];

	const lines = fullText.split("\n");
	const chunks: TextChunk[] = [];
	let currentLines: string[] = [];
	let currentChars = 0;

	function flush(): void {
		if (currentLines.length === 0) return;

		const chunkText = currentLines.join("\n").trim();
		if (!chunkText) return;

		chunks.push({
			text: chunkText,
			textHash: hashText(chunkText),
			index: chunks.length,
		});

		// Reason: Carry overlap lines from the end of this chunk into the next.
		// This means adjacent chunks share some context at their boundary,
		// preventing important content from being split across chunks.
		const overlapLines: string[] = [];
		let overlapSize = 0;
		for (let i = currentLines.length - 1; i >= 0; i--) {
			overlapSize += currentLines[i].length + 1; // +1 for newline
			overlapLines.unshift(currentLines[i]);
			if (overlapSize >= OVERLAP_CHARS) break;
		}

		currentLines = overlapLines;
		currentChars = overlapSize;
	}

	for (const line of lines) {
		const lineSize = line.length + 1; // +1 for newline

		if (currentChars + lineSize > MAX_CHUNK_CHARS && currentLines.length > 0) {
			flush();
		}

		currentLines.push(line);
		currentChars += lineSize;
	}

	// Flush remaining
	flush();

	return chunks;
}

/**
 * SHA-256 hash of text, used for dedup in embedding cache.
 */
export function hashText(text: string): string {
	return crypto.createHash("sha256").update(text, "utf8").digest("hex");
}

/**
 * Rough token count estimation (~4 chars per token for English text).
 * Used for cost tracking, not billing — real token count comes from API response.
 */
export function estimateTokens(text: string): number {
	return Math.ceil(text.length / 4);
}
