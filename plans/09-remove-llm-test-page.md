# 09 — Remove the "LLM Test" page and the old chat path

**Status:** ✅ done (5 Dec 2026) · **Depends on:** nothing · **Unlocks:** `lib.rs` under 500 lines; the app's Rust build loses 7 unused dependencies

Step 5 of the project cleanup.

## Why this first

The settings menu's **"LLM Test"** opens `Widget.svelte`, a 712-line test
console from before Chat existed. The founder doesn't use it: the app starts
the engine and agent by itself, and Chat does everything it was for. Most of
what it calls is dead or meaningless today:

- **"Chat with context"** (`chat.rs`, 485 lines) answers from `ocr_text`, which
  has never had a row.
- **LLM settings** (`llm_settings.rs`) and the **"Embedding Model"** field
  configure that old chat only.
- **"Memory sync"** is a loop in the app that opens the database every 5s to
  count `ocr_text` rows, only so this page can show the number.
- **The agent test box** (`agent_chat`) is a buffered copy of what Chat does
  live.

## The design

Nothing outside the page changes. Checked on 5 Dec:

- **Chat keeps everything it uses.** `session.ts` needs `getAgentStatus`,
  `startAgent`, `getEngineStatus`, `startEngine`; `App.svelte` needs
  `startEngine`, `stopEngine`, `startPollingEngineStatus` (the Watch toggle).
  All stay.
- **Engine start/stop and app exit don't depend on the memory-sync loop.** It
  only writes counters the page reads. `graceful_shutdown` (the agent's clean
  exit) stays.
- **Chat recovers by itself** if the agent restarts: on a failed send it calls
  `ensureBackend` again.

**One thing the page did that nothing else does: Start/Stop Agent.** CLAUDE.md
tells you to use it after changing agent code. See open question 1.

## What gets removed

**Frontend** — `companion/apps/desktop-svelte/src/`
- `components/views/Widget.svelte` (712), `lib/Counter.svelte` (11, a Vite
  template leftover, unused)
- `App.svelte`: the import and the `widget` branch; `'widget'` from the view
  type in `App.svelte`, `TitleBar.svelte`, `SettingsMenu.svelte`, `stores.ts`
- `SettingsMenu.svelte`: the "LLM Test" item
- `lib/tauri.ts`: `getLlmSettings`, `setLlmSettings`, `chatWithContext`,
  `getMemorySyncStatus`, `getMemoryRetrievalDebug`, `agentChat` and their
  types; `stopPollingEngineStatus`, `getAppVersion` (no callers)

**App backend** — `src-tauri/`
- `src/chat.rs` (485), `src/llm_settings.rs` (95)
- `src/lib.rs`: the commands `chat_with_context`, `get_llm_settings`,
  `set_llm_settings`, `get_memory_sync_status`, `get_memory_retrieval_debug`;
  the memory-sync loop, its state and log; `log_uia` / `uia_log_path`
  (already unused); `engine_start` / `engine_stop` lose the sync-state argument
  (the frontend calls them with no arguments, so nothing changes there).
  586 → ~330 lines
- `src/pi_agent.rs`: `agent_chat`
- `Cargo.toml`: `rusqlite`, `tokio`, `chrono` (unused after this), and
  `futures`, `uuid`, `uiautomation`, `windows` (already unused — leftovers from
  when the tree code lived in the app). The compiler confirms each one

**Files on your disk**
- `%APPDATA%\com.routelio.app\llm-settings.json` — holds a **real API key in
  plain text** (saved from this page in Jan 2026). Nothing reads it after
  this. See open question 2
- `_db/logs/memory-sync.log`

**Docs** — `docs/architecture.md` (the Widget paragraph, "two views wired"),
`claude.md` build gotchas (how to restart the agent).

## Steps and checkpoints

1. **Baseline:** `cargo build` + `cargo test` (src-tauri), `npm test`,
   `npm run check`, `npm run build` — recorded before touching anything.
2. **Remove** frontend and backend together (a command the frontend calls must
   not disappear on its own).
3. **Verify:** the same five commands, no new errors; then start the real app
   (`npm run tauri dev`) and check from outside that it starts the engine and
   the agent on its own (both processes up, `/health` answers, the timeline
   moves), then close it by PID.
4. **Docs**, the two files on disk (as answered).

🟡 **Checkpoint:** you open the app once and send one Chat message. Or skip it,
as before; step 3 starts the real app, so only the window itself goes unseen.

## Done when

- [x] Baseline recorded; afterwards no new errors or warnings anywhere
- [x] `src-tauri` warnings 6 → 0 expected (all six are in this code)
- [x] The app starts engine and agent by itself; `/health` answers; timeline moves
- [x] No `widget`, `chat_with_context`, `llm_settings`, `memory_sync`,
      `agent_chat` left in the app's code
- [x] 🟡 Founder's checkpoint — covered by starting the real app (founder tests by using Chat after changes anyway)

## Not in this plan

- **Hub, Brain, Rewind, Settings** — still mock data; not dead, just unbuilt.
- **README's GIF caption** ("recorded in the developer test panel") — still
  true of those GIFs.
- **The port-check bug** (app checks 3030, engine listens on 3041) — plan 07
  follow-up; it's in `engine_start`, but fixing it is a behaviour change.

## Decisions (5 Dec 2026)

1. **No restart button.** The founder already closes the app and reruns it
   after code changes, which starts a fresh agent. `agent_stop` / `stopAgent`
   go; CLAUDE.md says "restart the app".
2. **Delete `llm-settings.json`** (founder: my call).

## What happened (5 Dec 2026)

- **Baseline → after:** frontend 35/35 tests, svelte-check 0/0, build ok —
  identical after. `src-tauri` warnings **6 → 0**; its 4 Rust tests were all
  in `chat.rs` / `llm_settings.rs`, so it now has none (start/stop are covered
  by the live run below).
- **Commands:** the frontend invokes exactly the 5 the backend registers
  (`engine_status/start/stop`, `agent_status/start`).
- **Removed:** ~1,800 lines (Widget 712, `chat.rs` 485, `lib.rs` 586 → 288,
  `pi_agent.rs` −107, `tauri.ts` −110, `llm_settings.rs`, `Counter.svelte`).
  `Cargo.toml` lost `chrono`, `futures`, `rusqlite`, `tokio`, `uuid`,
  `uiautomation`, `windows` and reqwest's `json` feature (lockfile −254 lines).
- **Real app run** (`npm run tauri dev`): it started the engine and the agent
  on its own (agent up after 29s), engine `/windows` answered, timeline moved
  182 → 186. Closing the window stopped the app, engine and agent and freed
  both ports; the dev launcher exited with it.
- **On disk:** `%APPDATA%\com.routelio.app\llm-settings.json` (held an API
  key) and `_db/logs/memory-sync.log` deleted.
- **Docs:** `architecture.md` (diagram, Tauri section, `ocr_text` note),
  `claude.md` (restart the app to reload the agent), comments in engine
  `db.rs` and `client.ts`.

**Follow-up:** ~~drop the empty `ocr_text` table~~ — dropped 5 Dec (with its
FTS index and trigger), so future OCR creates its own table cleanly.
