# Architecture — how Routelio fits together today

What actually exists and runs, as of November 2026. For what we're *going* to
build, see [`../PLANNING.md`](../PLANNING.md).

---

## The shape of it

Three processes, one database.

```
                    ┌─────────────────────────────────┐
                    │  Tauri app (Svelte + Rust)      │
   you ───────────► │  Hub · Chat · Brain · Rewind    │
                    │  Settings                       │
                    └───────┬─────────────────┬───────┘
                            │ invoke()        │ spawns + HTTP/SSE
                            ▼                 ▼
                 ┌──────────────────┐   ┌──────────────────────────┐
                 │ Engine           │   │ Pi Agent service (Node)  │
                 │ Rust: eyes+hands │   │ port 3040, Hono + SSE    │
                 │ port 3041 (HTTP) │◄──┤ 8 tools, gpt-5.4-mini    │
                 └───┬──────────┬───┘   └────────────┬─────────────┘
              writes │          │ acts on            │ reads
                     ▼          ▼                    ▼
       ┌───────────────────┐  Windows UIA   ┌──────────────────────┐
       │ SQLite            │  (patterns —   │ SQLite               │
       │ _db/routelio.db   │  no mouse,     │ (same file, WAL)     │
       └───────────────────┘  no focus)     └──────────────────────┘
```

**The split that matters:** the engine records the **past** (foreground window,
every 2s, into the DB) and is also the only thing that touches the **present**:
the agent asks it for a live look at a window, and asks it to act. The Chat
view talks to the agent directly over SSE.

**Seeing and acting are one process.** A live look stamps a ref (`e12`) on
every element and the engine keeps the live element behind it, so "click e12"
operates the exact control the model was shown. See
[`fable-run.md`](fable-run.md) for why, and what it took.

---

## The three processes

### 1. Capture engine — `companion/services/routelio-engine/` (Rust)

The eyes. Walks the **foreground window's UIA accessibility tree** every 2s and
writes it to SQLite, plus a list of every visible window.

| File | Job |
|---|---|
| `main.rs` | The 2s capture loop |
| `uia.rs` | Accessibility-tree walk + the diff gate. Prunes hidden 1×1 browser chrome, but never a popup's root (`Window`/`Menu`): Windows 11 Notepad's open menu hangs off a popup that reports no size |
| `capture.rs` | Visible-window context — title, app, bounds, z-order |
| `http.rs` | Axum server on **3041**: the hands' routes, plus `/health` |
| `hands/` | **Acting.** See below |
| `db.rs` | SQLite storage |

No OCR. The RapidOCR pipeline was never switched on and was removed in Dec
2026 ([plan 07](../plans/07-remove-rapidocr.md)); if OCR comes back it will be
Windows' built-in one.

**Diff gating:** hashes the top three tree levels and skips the DB write when
nothing structural changed within 5s. Keeps the database from filling with
duplicates of a screen you're just reading.

**Live read** (`POST /snapshot`, below) walks a *named* window on demand rather
than the foreground one — same walker, same output shape, plus a ref on every
element. Costs 0.25s for Notepad, ~1s for Chrome, ~5s for VS Code. (It replaced
the first live read, `POST /capture` from plan 02, in Nov 2026.)
Port overridable with `ROUTELIO_ENGINE_PORT`.

#### The hands — `routelio-engine/src/hands/`

| Route | What it does |
|---|---|
| `POST /snapshot` | Live tree of a named window. Every node has a ref, plus `disabled` / `checked` / `selected` / `expanded` state |
| `POST /do` | **What the agent uses.** A sequence of actions on one window, each naming its element (`"Two"`, `"Customer name"`) or a ref (`"#e12"`), or entering a value (`{ "enter": "128" }`). Runs in order, stops at the first step it can't do, returns each step's verdict and effect |
| `POST /act` | Act on one ref: `click`, `open`, `right_click`, `select`, `toggle`, `expand`, `collapse`, `set_text`. Returns a verdict and what changed |
| `POST /keys` | A key combo or text to a window — the only route that needs the foreground |
| `POST /release` | End of a task: close any menu or drop-down the task opened and left open, and hand back a foreground still on loan |
| `POST /screenshot` | PNG of one named window (base64, long side ≤ 1280 px), even behind others. **Not used by the agent yet**: kept for apps with no usable tree (plans/06 found vision unreliable for judging formatting) |
| `GET /windows` | Every open window right now (the stored list is capped at 12) |
| `GET /desktop` | Foreground window and cursor (tests use it to prove an action stayed in the background) |

| File | Job |
|---|---|
| `snapshot.rs` | Walk a window, stamp refs, keep the elements, read each control's state (checked, selected, expanded/collapsed; for WinForms/Win32 menus, which have neither pattern, a ticked item or a menu header from the older MSAA state bits). Restores a minimised window (without focus) first |
| `resolve.rs` | Turn an element NAME into the one element it means — and refuse to guess between two (a list row and the button inside it, same name, mean the button) |
| `sequence.rs` | Run a list of actions in order, stop at the first that isn't done. A tied name gets one second look first (a menu can be drawn twice while it opens) |
| `popup.rs` | Menus and drop-downs: keep the borrowed foreground while one is open; if a background click "opened" one that shows nothing, open it again with the window in front; remember what the task opened so `/release` can close it |
| `enter.rs` | Enter a value as one step: into a named field, else on a keypad (the button for each character, found by name), else by keyboard. The model never spells a value out key by key |
| `identity.rs` | Keep a ref on the same control when its runtime id changes between walks |
| `window.rs` | Resolve a spoken window name — and refuse to guess between two. Skips cloaked "ghost" windows of suspended Store apps |
| `strategy.rs` | How an action is delivered: UIA pattern first, real input last. Exception: text into a `Document` is typed for real (see below) |
| `act.rs` | Act, re-read the window, decide the verdict |
| `diff.rs` | What changed between two looks. Text a control holds is shown as an escaped string (`"\"3000\""`, `"a\nb"`) |
| `format.rs` | How an editable document's text looks: a `format` note on `Document` nodes in live reads (`plain`, `bold italic "…"`, `bold "3000"; rest plain`), from UIA TextPattern |
| `screenshot.rs` | One window as a PNG (`xcap`, works behind other windows) |
| `input.rs`, `keys.rs` | Real keyboard/mouse, and borrowing the foreground politely. Text is typed one character per `SendInput`, 20 ms apart (bursts came out garbled in a busy app) |

**Pattern-first.** Invoke / Toggle / SelectionItem / ExpandCollapse / Value
operate a control directly, so the default path uses **no mouse and no focus**
and works on a window behind others. That depends on one setting — the UIA
client is created with `AutoSetFocus = false` (`uia::new_automation`); with
the default, every pattern call drags the target window to the front.

**Every action ends in one verdict:** `ok` (effect observed), `unconfirmed`
(changed, but not as expected), `sent` (keys delivered, nothing to confirm),
`no_change` (delivered, window identical), `refused` (disabled / read-only /
not found / ambiguous — not attempted), `failed`. These are verdicts on a
STEP: it landed. Whether the TASK came out right is judged separately, by the
agent service's result check.

**Keystrokes borrow the foreground:** the engine brings the window forward,
sends the keys, and restores focus and cursor straight away.

**Documents are typed into, not set** (plans/06). `SetValue` writes past the
app's own typing, so in a `Document` (Notepad, Word, a mail body) Bold/Italic
never applied and an append rewrote the whole text, wiping its formatting.
`set_text` on a `Document` therefore types real keys; plain `Edit` fields keep
`SetValue` (background, read back). The caret isn't moved when it's already at
the end, so a Bold just switched on stays on.

**Formatting is read, not guessed.** Live reads give every editable document
(`IsReadOnly = false`, so not web pages) a `format` note from TextPattern. It
says `plain` out loud, so a missing note means "this app doesn't report
formatting". A screenshot judged by gpt-5.4-mini called plain text bold about
1 time in 4; TextPattern is exact.

### 2. Pi Agent service — `companion/services/pi-agent-service/` (Node + TS)

The brain. A Hono HTTP server on **3040** with SSE streaming, running
`@mariozechner/pi-agent-core` on **gpt-5.4-mini**.

| File | Job |
|---|---|
| `server.ts` | HTTP + SSE |
| `agent.ts` | The agent loop, model config (Responses API, low reasoning), tool registration, history pruning |
| `run-task.ts` | One request end to end: agent → **result check** → one repair → own up if still wrong. Used by `/chat` and by the e2e tests |
| `result-check.ts` | After acting: a separate model call compares the outcome the user asked for with a fresh read of the window and the engine's record of what was entered |
| `task-cost.ts` | What each task cost, split into agent / check / repair / own_up. One `[cost]` line on stderr and one JSON line in `logs/task-costs.jsonl` per task, including tasks that errored |
| `system-prompt.ts` | The contract between the model and the tools |
| `ui-events.ts` | Trims agent events to what the Chat view needs (no 40 KB trees per frame) |
| `timeline/` | **Memory.** A worker turns the engine's captured trees into timeline sessions (every 5s): private windows and password fields dropped, navigation learned and stripped, text capped. No embeddings, no API calls |
| `db.ts` | The shared writable SQLite connection |
| `tools/` | The eight tools. `engine-client.ts` is the one place that talks to the engine |

**The eight tools:**

| Tool | What it does |
|---|---|
| `list_windows` | Every open window, live from the engine |
| `get_screen_context` | The UIA tree for a window — from the DB, or `live: true` for a fresh one **with refs**. Shows the data's age on every read |
| `what_happened` | The recorded timeline — what the user was doing, when |
| `search_memory` | Keyword search over past screen activity |
| `open_application` | Launch an app (via Terminator), or find it if already open; returns its live tree |
| `click_element` | Click elements by name and enter values (`{ enter }`), **as one ordered sequence**. Background |
| `type_text` | Put text into a named field (background `SetValue`, read back to confirm) or document (real typing, foreground); or keystrokes to a window |
| `press_key` | Key combos — `Enter`, `Ctrl+S`. Foreground tier. A Ctrl/Alt/Win shortcut must come from the user or a window (`tools/shortcut-guard.ts`); select-all, copy, undo and find always allowed |

Action tools return the engine's verdict first, then each step as "element →
what it did", then what changed. The model names elements as the tree shows
them; refs are a fallback for ambiguous or unnamed ones. A refused action
stops the rest of the batch it was sent in (`tools/turn-guard.ts`).

**Where did this number come from?** (`tools/provenance.ts`): before a
value is entered, every multi-digit number in it must appear in the user's
request or in something a window showed during the conversation (read-tool
results and engine-reported effects — never the agent's own arguments). A
number the agent worked out in its head is refused before anything is typed;
it has to get an app to calculate it and use the displayed result. This
proves a number is *real*, not that it is *right* — correctness is the result
check's job.
`@mediar-ai/terminator` is used only to launch apps.

**Looking behind controls** (`tools/reveal.ts`): a tree only shows what is on
screen, and the model's idea of an app can be wrong. Every live read (and
`open_application`) ends with a "May reveal more when pressed" line naming
the toggles, menus, closed dropdowns and tabs not open. The agent may press
one just to look; the engine's diff says what appeared ("Log" → "Log base
Y"). It must close or undo what it opened only to look, keep changes the task
needed, and never press anything that saves, sends or deletes to look. When
an action leaves a menu open, its result says so and to close it with Escape.

**The result check** (`run-task.ts`, `result-check.ts`): when a request
changed something, one more look is taken and a separate model call (medium
reasoning, never shown the agent's own account) decides whether the outcome
is what was asked for. It reads the windows that were acted on and the ones
the agent read during the task (the source of a copy, say). If the request itself says to do it in an app, every operation it names must have been done by the app; a worked-out number typed in fails the check. If it says how, it must be done that way. Only what the evidence shows counts: formatting is confirmed only by a `format` note, and asked-for formatting with no note is "unclear", never "achieved" (a Bold button being on doesn't count). A mismatch sends
the agent back once — unless it came from a step the engine refused, which a
retry can't fix; if it is still wrong after a retry, the agent is told to
stop and say so. The verdict is streamed to the
Chat view, which shows "Verified" only for this check — never for a step.

**Pre-attached screen summary:** a small `[Screen context] Focused: X · Open: …`
block is stapled onto every user message, so the model knows what's open without
spending a tool call to ask. Built from the engine's live window list.

**History pruning** (`transformContext`): UIA tree dumps are enormous, so once
history passes ~60k tokens the oldest tool results get replaced with placeholders.
Without this, a few questions in a row would 429.

### 3. Tauri app — `companion/apps/desktop-svelte/`

The body. Rust side in `src-tauri/src/` — `lib.rs` (starts and stops the
engine), `pi_agent.rs` (starts the agent, finds its port, shuts it down).
Five commands in all: `engine_status` / `engine_start` / `engine_stop`,
`agent_status` / `agent_start`. Frontend wrappers in `src/lib/tauri.ts`.

**One view is wired to the backend: `Chat.svelte`** — the product surface and
the default view. It connects to the agent service directly
(`src/lib/agent/client.ts`, SSE over `fetch`) and draws a live action feed: one
row per step, coloured by the engine's verdict, marked "background" or "took
focus". Pure logic lives in `src/lib/agent/turn.ts` (events → transcript) and
`sse.ts`, both unit-tested. (The old "LLM Test" page was removed in Dec 2026,
[plan 09](../plans/09-remove-llm-test-page.md).)

Hub, Brain, Rewind and Settings are designed shells rendering hardcoded mock
data.

The app owns both subprocesses and **starts them on launch**
(`src/lib/agent/session.ts`): starts the engine, spawns the Node agent and
discovers its port from stdout. On exit it stops the engine and shuts the agent
down gracefully via `POST /shutdown` with a force-kill fallback.

---

## The database — `_db/routelio.db` (WAL)

**Written by the Rust engine:**
`frames`, `frame_context`, `uia_trees`. *(Databases from before Dec 2026 also
hold an empty `ocr_text` table. Nothing reads it any more.)*

**Written by the Node service:**
`timeline` (+ `timeline_fts`, FTS5), `timeline_line_stats`, `meta` (the
timeline worker's checkpoint)

**Memory is keyword search, not semantic.** `search_memory` matches words in
`timeline_fts`; `what_happened` reads the timeline by time. Embedding raw
captures was measured at ~13.2M tokens/hour and switched off in Sept 2026
([plan 05](../plans/05-memory-timeline.md)); the unused pipeline was removed in
Dec 2026 ([plan 08](../plans/08-remove-embedding-pipeline.md)). Semantic search
returns with Tier 2, over summaries (`docs/design/memory-layer.md`).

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
| **Terminator** (mediar.ai) | Same UIA stack. One-line-per-node compact format, `maxDepth` caps, index refs for scoping, diff-after-action instead of re-dumping. Was the action layer until Nov 2026; now only launches apps |
| **OpenClaw** | Compact text trees with short refs, hard char caps plus a truncation marker, and the sliding-window history pruner we copied |
| **Screenpipe** | "Retrieve, don't dump" — return the top-N searched rows, not the whole screen. The model for `search_memory` |

## Environment variables

| Variable | What for |
|---|---|
| `OPENAI_API_KEY` | Chat, the agent loop and the result check. Lives in `companion/services/pi-agent-service/.env` |
| `ROUTELIO_AGENT_THINKING` | Agent reasoning level: `off` / `minimal` / `low` (default) / `medium` / `high`. Billed as output tokens |
| `ROUTELIO_COST_LOG` | Where task costs are written (default `pi-agent-service/logs/task-costs.jsonl`, gitignored) |
| `ROUTELIO_ENGINE_PORT` | Engine HTTP port (default 3041) |
| `ROUTELIO_ENGINE_LOG_DIR` / `ROUTELIO_ENGINE_LOG_LEVEL` | Engine log location and `RUST_LOG` level |

## Two separate Rust builds

`cargo build` in the engine does **nothing** for the Tauri backend, and vice
versa — and the app prefers a stale debug exe over a fresh release one, so it's
easy to lose a change and not notice.

**The rules live in [`../claude.md`](../claude.md) under "Build gotchas"** — one
copy, so they can't drift. Read them before building anything.
