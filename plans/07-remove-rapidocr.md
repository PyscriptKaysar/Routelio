# 07 — Remove RapidOCR and the dead OCR code

**Status:** ✅ done (3 Dec 2026) · **Depends on:** nothing · **Unlocks:** a smaller engine; Windows OCR later starts from a clean slate

Step 2 of the project cleanup. (Step 1, a clean root, was disk-only: clones moved
to `_reference/`, the unused screenpipe tree and empty folders deleted.)

## Why this first

OCR has been off since the engine was written, and we won't bring RapidOCR back:
when we need OCR it will be Windows' own (`docs/design/vision-layer.md` already
says to drop the Python sidecar for the easy-setup story). What's left is a
Python server, a 464 MB virtualenv, a Rust client nobody calls, a screenshot
gate, a DB table that has never had a row, and seven command-line options the
engine accepts and ignores. None of it runs, but all of it has to be read
around.

## The design

Nothing that works changes. The engine still records the foreground window's
tree and the window list every 2s, the agent's live reads and actions are
untouched, and `/screenshot` keeps working (it has its own code in `hands/`).

**The trap:** the app starts the engine with OCR and audio options
(`lib.rs` `engine_start`: `--ocr-engine`, `--vad-engine`, `--vad-sensitivity`,
`--disable-audio`, plus two OCR env vars). If the engine drops those options and
the app still passes them, the engine refuses to start. So the engine and the
app change **in the same step** and are tested together.

**The `ocr_text` table:** the engine stops creating it, but we don't drop it
from your existing database. Reason: the Widget's old "chat with context"
(`chat.rs`) and its "Kept" counter (`lib.rs` `get_sqlite_stats`) still read it.
On your database it stays, empty, so they behave exactly as today. They go
with the old chat path in a later step.

## What gets removed

**Engine** — `companion/services/routelio-engine/`
- `src/ocr.rs` and `src/frame_diff.rs` (whole files)
- `capture.rs`: `capture_desktop`, `resize_capture`, `CapturedScreen`,
  `save_frame_metadata`, `process_ocr` — none has a caller. Kept:
  `collect_window_context` and `capture_window_context_only` (the 2s loop uses them)
- `main.rs`: the 7 ignored options (`ocr_engine`, `vad_engine`,
  `vad_sensitivity`, `disable_audio`, `frame_diff_enabled`,
  `frame_diff_threshold`, `force_ocr_every_frames`), the OCR client and
  frame-diff setup, the `data/` image folder, the commented-out OCR worker
- `db.rs`: the `ocr_text` table, its FTS table and trigger, `insert_ocr`, and
  `search` (no caller)
- `Cargo.toml`: `reqwest` and `image-compare` (only OCR used them; the compiler
  will confirm). `image` stays — `/screenshot` uses it

**App** — `companion/apps/desktop-svelte/src-tauri/src/lib.rs`
- In `engine_start`: stop passing the four options and the two OCR env vars,
  and stop reading the `ROUTELIO_ENGINE_VAD_*`, `ROUTELIO_ENGINE_DISABLE_AUDIO`
  and `ROUTELIO_OCR_CUSTOM_*` env vars

**Files and folders**
- `companion/tools/rapidocr-server/` (5 tracked files + `.venv` + `__pycache__`),
  then `companion/tools/` (empty)
- `test-ocrimages/` (OCR test screenshots, never committed)
- `_db/data/` (the OCR image folder, empty)

**Docs and comments** — `docs/architecture.md`, `TECHSTACK.md`, `claude.md`
build gotchas, `docs/design/vision-layer.md` (the OCR-route row), and four
comments that mention RapidOCR or OCR (`pi_agent.rs`, `server.ts`, `schema.ts`,
`screen.ts`).

## Steps and checkpoints

1. **Engine + app together.** Make the removals above, `cargo build` the engine
   (app closed), `cargo test` in the engine and in `src-tauri`.
2. **Run it.** Start the app (`npm run tauri dev`); check against the engine
   log, the database and the agent (see "Done when").
3. **Delete the folders**, update the docs and comments.

🟡 **Checkpoint:** you start the app and use Chat once (e.g. "open Calculator
and work out 12 × 3"). If it reads and acts as before, the plan is done.

## Done when

- [x] Engine builds with no new warnings; engine and `src-tauri` tests pass
- [x] The app starts the engine: status "running", no "unexpected argument" in
      the engine log
- [x] New `frames` and `uia_trees` rows appear in `_db/routelio.db` every ~2s
- [x] A live read and one action work through the agent (`tests/smoke-hands.ts`)
- [x] 🟡 Founder's Chat check — skipped by the founder (to save credits): the
      engine was verified with the app's exact arguments instead
- [x] No mention of RapidOCR, `ocr.rs`, `frame_diff` or `OCR_API_URL` outside
      `docs/archive/` and this plan

## Not in this plan

- **`chat.rs` and the Widget's OCR reads.** They go with the old chat path,
  next step — that needs your call on the Widget.
- **Dropping `ocr_text` from your database.** Harmless and empty; it goes when
  nothing reads it.
- **Windows OCR itself.** Not needed yet (TASK.md: "not next").
- **The engine's `--port` option.** Also ignored by the engine, but it isn't
  OCR. Noted for later: the app checks port **3030** is free before starting
  the engine, while the engine actually listens on **3041**, so that check
  tests the wrong port.

## Open questions

None blocking.

## What happened (3 Dec 2026)

- **Engine:** warnings 22 → 1 (the one left, `UIAError::NotSupported`, isn't
  OCR). Tests 93 → 89: the four that went were `frame_diff.rs`'s own tests of
  the OCR gate.
- **Started the new engine with exactly the app's options** (`--port 3030
  --data-dir …`) on a fresh scratch database: no errors, the 2s loop wrote
  `frames` / `frame_context` / `uia_trees`, no `ocr_text` table created,
  `GET /windows` answered.
- **`tests/smoke-hands.ts`:** all 41 checks pass against the new engine.
- **`src-tauri`:** same 6 warnings as before, 4 lib tests pass. The app-run
  boxes above were checked by running the engine directly with the app's
  arguments; the full app run is the founder's checkpoint.

**Follow-ups found on the way (not done):**
- ~~`src-tauri/examples/test_easy.rs` broke `cargo test`~~ — deleted in the
  junk sweep, 3 Dec; full `cargo test` passes again.
- The port check: the app tests 3030, the engine listens on 3041 (see above).
- ~~`pi-agent-service/dist/` stale build output~~ — deleted, 3 Dec.
