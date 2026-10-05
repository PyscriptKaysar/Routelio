# Architecture — how Routelio fits together today

What actually exists and runs, as of September 2026. For what we're *going* to
build, see [`../PLANNING.md`](../PLANNING.md).

---

## The shape of it

Three processes, one database.

```
                    ┌─────────────────────────────────┐
                    │  Tauri app (Svelte + Rust)      │
   you ───────────► │  Hub · Chat · Brain · Rewind    │
                    │  Widget · Settings              │
                    └───────┬─────────────────┬───────┘
                            │ invoke()        │ spawns + HTTP/SSE
                            ▼                 ▼
                 ┌──────────────────┐   ┌──────────────────────────┐
                 │ Capture engine   │   │ Pi Agent service (Node)  │
                 │ Rust, every 2s   │   │ port 3040, Hono + SSE    │
                 │ port 3041 (HTTP) │◄──┤ 7 tools, gpt-5.4-mini    │
                 └────────┬─────────┘   └────────────┬─────────────┘
                          │ writes                   │ reads
                          ▼                          ▼
                    ┌──────────────────────────────────────┐
                    │   SQLite  _db/routelio.db  (WAL)     │
                    └──────────────────────────────────────┘
                                                      │ acts on
                                                      ▼
                                          @mediar-ai/terminator → Windows UIA
```

**The split that matters:** the engine records the **past** (foreground window,
every 2s, into the DB). The agent reads the **present** (pulls the latest tree
from the DB on each question, or asks the engine for a live capture when the
question means "right now").

---

## The three processes

### 1. Capture engine — `companion/services/routelio-engine/` (Rust)

The eyes. Walks the **foreground window's UIA accessibility tree** every 2s and
writes it to SQLite, plus a list of every visible window.

| File | Job |
|---|---|
| `main.rs` | The 2s capture loop |
| `uia.rs` | Accessibility-tree walk + the diff gate |
| `capture.rs` | Visible-window context — title, app, bounds, z-order |
| `http.rs` | Axum server on **3041**: `POST /capture` for live reads |
| `db.rs` | SQLite storage |
| `ocr.rs`, `frame_diff.rs` | OCR + screenshot pipeline — **present but disabled** |

**Diff gating:** hashes the top three tree levels and skips the DB write when
nothing structural changed within 5s. Keeps the database from filling with
duplicates of a screen you're just reading.

**Live capture** (`POST /capture`, `{ window, maxDepth }`) walks a *named* window
on demand rather than the foreground one — same walker, same output shape. Costs
0.25s for Notepad, ~1s for Chrome, ~5s for VS Code.
Port overridable with `ROUTELIO_ENGINE_PORT`.

### 2. Pi Agent service — `companion/services/pi-agent-service/` (Node + TS)

The brain. A Hono HTTP server on **3040** with SSE streaming, running
`@mariozechner/pi-agent-core` on **gpt-5.4-mini**.

| File | Job |
|---|---|
| `server.ts` | HTTP + SSE |
| `agent.ts` | The agent loop, model config, tool registration, history pruning |
| `embedding-worker.ts` | Background embedder — polls every 10s |
| `db.ts` / `schema.ts` | SQLite + sqlite-vec setup |
| `extract-chunks.ts` / `embed.ts` | Chunking and the embeddings API client |
| `tools/` | The seven tools |

**The seven tools:**

| Tool | What it does |
|---|---|
| `list_windows` | Every visible window, from `frame_context` |
| `get_screen_context` | The UIA tree for a window — from the DB, or `live: true` for a fresh capture. Shows the data's age on every read |
| `search_memory` | Hybrid semantic + keyword search over past screen activity |
| `open_application` | Launch an app |
| `click_element` | Find and click a UI element |
| `type_text` | Type into an element |
| `press_key` | Key combos — `Enter`, `Ctrl+S` |

**Pre-attached screen summary:** a small `[Screen context] Focused: X · Open: …`
block is stapled onto every user message, so the model knows what's open without
spending a tool call to ask.

**History pruning** (`transformContext`): UIA tree dumps are enormous, so once
history passes ~60k tokens the oldest tool results get replaced with placeholders.
Without this, a few questions in a row would 429.

### 3. Tauri app — `companion/apps/desktop-svelte/`

The body. Rust side in `src-tauri/src/` — `lib.rs` (commands), `chat.rs`,
`pi_agent.rs`. Frontend IPC wrappers in `src/lib/tauri.ts`.

**Only one view is actually wired to the backend: `Widget.svelte`** — and it's a
developer test panel (LLM settings, memory-sync readout, two prompt boxes), not a
product surface. Hub, Chat, Brain, Rewind and Settings are designed shells
rendering hardcoded mock data. `plans/03-live-chat.md` starts connecting them.

**Agent responses don't stream to the UI.** `pi_agent.rs` buffers the whole SSE
body and keeps only the final message; every `agent_event` is discarded. Also
plan 03.

It owns both subprocesses: starts and stops the engine, spawns the Node agent and
discovers its port from stdout, shuts the agent down gracefully via
`POST /shutdown` with a force-kill fallback, and kills orphans on exit.

---

## The database — `_db/routelio.db` (WAL)

**Written by the Rust engine:**
`frames`, `frame_context`, `uia_trees`, `ocr_text` *(empty — OCR is off)*

**Written by the Node service:**
`content_chunks`, `chunks_vec` (sqlite-vec vec0, cosine), `chunks_fts` (FTS5),
`embedding_cache`, `meta`

**Semantic memory:** UIA trees → text → ~400-token chunks with 80 overlap →
`text-embedding-3-small` (1536 dims) → `chunks_vec`. Search merges vector and
BM25 results **0.7 / 0.3** with min-max normalisation. Content-hash dedup, a
500K-token/day budget (~$0.01/day), and sub-batching under OpenAI's
300k-token/request cap.

---

## Key design decisions, and why

**Accessibility tree first, not pixels.** Structured, <100ms, free, private, and
directly actionable — the tree tells you what a thing *is*, not just what it looks
like. This is where the field landed: Google's pixel-based Project Mariner was
shut down in May 2026 for being compute-heavy and error-prone.

**Compact text, not JSON.** Trees go to the model as indented `[Button] Save
(focused)` lines — 3-5x fewer tokens than JSON.

**Caps everywhere.** A VS Code UIA tree is around 370k tokens, larger than the
model's entire context window. So: depth cap (~20), char budgets (~15k overview /
~40k when scoped to one window), a truncation marker, and history pruning.

**HTTP between the processes, not the database.** A DB-polled request would wait
up to 2s for the next engine tick plus agent polling — 2-4s for a question that
literally means "right now". HTTP is 100-300ms.

## What we studied

| Project | What we took |
|---|---|
| **Terminator** (mediar.ai) | Same UIA stack. One-line-per-node compact format, `maxDepth` caps, index refs for scoping, diff-after-action instead of re-dumping |
| **OpenClaw** | Compact text trees with short refs, hard char caps plus a truncation marker, and the sliding-window history pruner we copied |
| **Screenpipe** | "Retrieve, don't dump" — return the top-N searched rows, not the whole screen. The model for `search_memory` |

## Environment variables

| Variable | What for |
|---|---|
| `OPENAI_API_KEY` | Chat, the agent loop, and embeddings. Lives in `companion/services/pi-agent-service/.env` |
| `ROUTELIO_ENGINE_PORT` | Engine HTTP port (default 3041) |
| `OCR_API_URL` | Engine OCR endpoint — only relevant if OCR is re-enabled |
| `ROUTELIO_ENGINE_LOG_DIR` / `ROUTELIO_ENGINE_LOG_LEVEL` | Engine log location and `RUST_LOG` level |

## Two separate Rust builds

`cargo build` in the engine does **nothing** for the Tauri backend, and vice
versa — and the app prefers a stale debug exe over a fresh release one, so it's
easy to lose a change and not notice.

**The rules live in [`../claude.md`](../claude.md) under "Build gotchas"** — one
copy, so they can't drift. Read them before building anything.
