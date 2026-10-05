/**
 * Shared DB path resolution for all tools.
 *
 * Reason: All tools need the same path to routelio.db.
 * Centralizing avoids duplication and makes it easy to change
 * (e.g., via env var or config) later.
 */

import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Reason: 5 levels up from tools/ → src/ → pi-agent-service/ → services/ → companion/ → repo root
const DB_PATH = path.resolve(__dirname, "../../../../../_db/routelio.db");

export function getDbPath(): string {
	return process.env.ROUTELIO_DB_PATH ?? DB_PATH;
}
