# Understanding Log

## 2026-01-24 — Tauri Engine Command Stubs

**What was done**
- Added minimal Rust command stubs to start/stop the engine and report status.
- Kept everything in-memory (no real capture yet) so the app still launches.

**Why**
- We need a reliable Frontend ↔ Backend bridge first, before wiring real capture code.
- This gives us a safe, testable baseline without breaking UI or adding complexity.

**Files touched (brief)**
- `companion/apps/desktop/src-tauri/src/lib.rs`
  - Removed the default `greet` command.
  - Added `EngineStatus` (state, last_update, error) and `EngineState` (Mutex).
  - Added commands:
    - `engine_status` → returns current status
    - `engine_start` → sets state to `running`
    - `engine_stop` → sets state to `idle`
  - Registered commands in `.invoke_handler(...)` and added `.manage(...)` for shared state.
- `companion/apps/desktop/src-tauri/Cargo.toml`
  - Already included `serde` + `serde_json` needed for JSON-friendly command responses.

**Result**
- App builds and launches normally.
- Backend now exposes safe stub commands for later UI wiring.

## 2026-01-24 — Engine Button Wiring (UI)

**What was done**
- Wired the Engine panel buttons to the Tauri commands (`engine_start`, `engine_stop`).
- Status pill now reflects the backend state.

**Why**
- Verifies the Frontend ↔ Backend bridge works end-to-end before real capture logic.

**Files touched (brief)**
- `companion/apps/desktop/src/App.tsx`
  - Added `invoke(...)` calls for status/start/stop.
  - Added local state to reflect status in the UI.
- `companion/apps/desktop/src/App.css`
  - Added pill color variants for running/error states.

**Result**
- Clicking Start/Stop changes the status pill (stubbed, no real recording yet).

## 2026-01-24 - Screenpipe Core Map (Draft)

**What was done**
- Wrote a draft extraction map for which Screenpipe modules to keep vs drop.

**Why**
- Keeps our scope focused on capture/storage/ocr/audio and avoids marketplace complexity.

**Files touched (brief)**
- `companion/docs/screenpipe-core-map.md`

## 2026-01-24 - Screenpipe Engine Extraction (Initial Copy)

**What was done**
- Copied the selected Screenpipe engine crates into `companion/services/engine`.

**Why**
- Creates a local, modifiable engine workspace we control before trimming deps.

**Files touched (brief)**
- `companion/services/engine/Cargo.toml`
- `companion/services/engine/Cargo.lock`
- `companion/services/engine/rust-toolchain.toml`
- `companion/services/engine/screenpipe-core/`
- `companion/services/engine/screenpipe-vision/`
- `companion/services/engine/screenpipe-audio/`
- `companion/services/engine/screenpipe-db/`
- `companion/services/engine/screenpipe-events/`
- `companion/services/engine/screenpipe-server/`

## 2026-01-24 - Engine Workspace Trim

**What was done**
- Removed non-copied members from the engine workspace list.

**Why**
- Keeps the workspace aligned with what we actually extracted.

**Files touched (brief)**
- `companion/services/engine/Cargo.toml`

## 2026-01-24 - Screenpipe Audio Build Fix (ONNX Runtime Path)

**What was done**
- Updated `screenpipe-audio/build.rs` to unzip ONNX Runtime into the crate directory instead of a missing `screenpipe-app-tauri` path.
- ONNX Runtime is required for the audio/STT pipeline (via `ort` + Whisper).

**Why**
- The extracted engine workspace does not include `screenpipe-app-tauri`, so the old path caused a `failed to rename` error.

**Files touched (brief)**
- `companion/services/engine/screenpipe-audio/build.rs`

## 2026-01-24 - CRT Mismatch Fix (Windows)

**What was done**
- Removed the forced static CRT flags from `screenpipe-audio/build.rs`.

**Why**
- Static CRT caused linker mismatches (`/MTd` vs `/MD`) between native deps (knf/whisper).

**Files touched (brief)**
- `companion/services/engine/screenpipe-audio/build.rs`

## 2026-01-24 - CMake Policy Compatibility (Windows)

**What was done**
- Added a workspace env config so CMake uses a compatible policy minimum (3.5).

**Why**
- CMake 4 removed legacy policy support, which breaks older CMakeLists in native deps (libsamplerate/knf).

**Files touched (brief)**
- `companion/services/engine/.cargo/config.toml`

## 2026-01-24 - CRT/Debug Mismatch (Windows)

**What was done**
- Forced `KNF_STATIC_CRT=0` in the engine workspace env config.

**Why**
- Debug builds were linking knf with static CRT while other libs were dynamic release, causing LNK2038.

**Files touched (brief)**
- `companion/services/engine/.cargo/config.toml`

## 2026-01-24 - MSVC Runtime Alignment (CMake)

**What was done**
- Forced CMake to use the dynamic MSVC runtime (`/MD`) for native deps.

**Why**
- knf was still compiling with `/MT` in release, causing LNK2038 mismatches.

**Files touched (brief)**
- `companion/services/engine/.cargo/config.toml`

## 2026-01-24 - knf-rs Local Patch (Windows CRT)

**What was done**
- Vendored `knf-rs` into the engine workspace and patched its build script.
- Forced dynamic CRT (`static_crt(false)`) and always reconfigure CMake.
- Added a workspace patch to use the local knf-rs instead of the git dependency.

**Why**
- knf-rs cached `/MT` builds, causing link errors against `/MD` libs.

**Files touched (brief)**
- `companion/services/engine/vendor/knf-rs/sys/build.rs`
- `companion/services/engine/Cargo.toml`

## 2026-01-24 - Screenpipe Integrations Added Back

**What was done**
- Added `screenpipe-integrations` back to the engine workspace because `screenpipe-vision` depends on it.

**Why**
- `cargo check` failed without it; this unblocks building the extracted engine.

**Files touched (brief)**
- `companion/services/engine/Cargo.toml`
- `companion/services/engine/screenpipe-integrations/`


## 2026-01-24 - Engine Build Fix (Windows, CRT mismatch)

**Result**
- `screenpipe-server` now builds and runs (help output confirmed).

**Long-term fix (preferred)**
- Keep everything on **dynamic CRT (/MD)** and stop knf from forcing `/MT`.
- Patch: remove the hardcoded `/MT` flags in
  `companion/services/engine/vendor/knf-rs/sys/knfc/CMakeLists.txt`
  so it respects `CMAKE_MSVC_RUNTIME_LIBRARY`.

**Why this is better**
- No need to set manual env vars every build.
- Avoids static CRT size bloat and symbol collisions.

**Notes**
- Temporary workaround (static CRT via env vars) works, but we are not keeping it as the default path.

## 2026-01-24 - Tauri Engine Process Wiring (Dev)

**What was done**
- Replaced the stubbed start/stop with real process spawning for the engine CLI.
- Added an engine binary lookup that finds `companion/services/engine/target/*/screenpipe.exe`.

**Why**
- Lets us start/stop the actual engine from the Tauri UI without manual CLI steps.
- Keeps it dev-friendly while we decide packaging later.

**Files touched (brief)**
- `companion/apps/desktop/src-tauri/src/lib.rs`
  - Added `EngineRuntime` to track child process.
  - `engine_start` now spawns `screenpipe.exe`.
  - `engine_stop` kills the child process.
  - `engine_status` checks if the process is still alive.

## 2026-01-24 - Engine Logs to File (Dev)

**What was done**
- Redirected engine stdout/stderr to a log file instead of the terminal.
- Added env override for log directory and log level.

**Why**
- Avoids console spam and preserves logs for debugging.

**Files touched (brief)**
- `companion/apps/desktop/src-tauri/src/lib.rs`
  - `ROUTELIO_ENGINE_LOG_DIR` to choose log folder.
  - `ROUTELIO_ENGINE_LOG_LEVEL` to set `RUST_LOG`.
  - Default log path: `companion/services/engine/logs/engine-<timestamp>.log`.

## 2026-01-24 - Engine Port Guard

**What was done**
- Added a local port check before starting the engine process.

**Why**
- Prevents a restart loop and log spam when port 3030 is already in use.
- Surfaces a clear error message instead of continuously restarting.

**Files touched (brief)**
- `companion/apps/desktop/src-tauri/src/lib.rs`

## 2026-01-25 - Recording Notes (Audio + "Sped-Up" Video)

**Audio in MP4**
- The MP4 files are **video-only** by design.
- Audio is captured separately (audio chunks + transcripts) and linked by timestamps in the DB.
- So it’s normal that MP4 playback has no sound.

**Why videos look sped-up**
- Default capture is **1 FPS** and it can skip idle frames.
- That makes playback look faster, but it’s just low‑fps sampling and change‑based capture.
## 2026-01-26 - VAD (Voice Activity Detection) Bug Investigation

**What is VAD**
- VAD = Voice Activity Detection filter that detects when someone is speaking vs silence/background noise.
- Used to avoid transcribing hours of silence/noise → saves CPU, disk space, and cost.

**Why we need it for Companion OS**
- **Cost savings:** Whisper transcription is expensive (CPU/GPU). Recording 24/7 means most audio is silence → wasted resources.
- **Database size:** Without VAD, 24/7 recording creates massive data (10GB/day instead of 1GB/day).
- **Better UX:** Users don't want transcriptions of fan noise, keyboard clicks, or silence.
- **Battery/Performance:** Running transcription constantly drains battery and CPU.

**The Bug**
- Audio files are created but **0 audio_chunks and 0 audio_transcriptions in database**.
- Root cause: VAD detects `speech_ratio: 0` (0% speech frames) for all audio.
- Even though we removed the early return in `stt.rs`, the `prepare_segments()` function returns an empty segments channel when VAD fails.
- The transcription loop (`while let Some(segment) = segments.recv().await`) never runs → no transcription → nothing in DB.

**What was tried (all failed)**
1. Disabled VAD threshold check completely.
2. Reversed WebRTC VAD sensitivity mapping.
3. Switched to Silero VAD (but still using WebRTC in practice).
4. Lowered sensitivity thresholds dramatically.

**Why it failed**
- WebRTC VAD is too strict about audio format (requires exact sample rates: 8/16/32/48kHz and specific chunk sizes: 10ms/20ms/30ms frames).
- Current implementation uses 1600-sample chunks (100ms at 16kHz) which doesn't match WebRTC requirements.
- Silero VAD config wasn't actually being applied (logs show WebRTC is still active).

**Files touched (brief)**
- `companion/services/engine/screenpipe-audio/src/speaker/prepare_segments.rs`
- `companion/services/engine/screenpipe-audio/src/vad/webrtc.rs`
- `companion/services/engine/screenpipe-audio/src/vad/mod.rs`
- `companion/services/engine/screenpipe-audio/src/transcription/stt.rs`

**Status**
- **Bug remains unfixed.** Audio recording works, but transcriptions don't reach the database.

**Next steps (deferred)**
- Implement custom VAD from scratch later (not recommended but we have to since we cant fix it, so use proven tools like Silero or PyAnnote).

**Scope of VAD (what it touches)**
- VAD is only used in the **audio pipeline** to gate what gets segmented/transcribed.
- It affects **microphone input** and **system/output audio** capture.
- It does **not** affect video capture, OCR, or vision processing.

## 2026-01-26 - Audio Chunk DB Mismatch + Duplicate Transcription

**What was observed**
- During a 4-chunk output-audio test, only **3** `audio_chunks` rows were created.
- The **missing chunk** exists on disk but **has no DB row**, so it cannot be transcribed.
- One chunk (`..._13-24-39.mp4`) was **inserted twice** and produced **duplicate transcriptions** (identical text).

**Evidence (from logs/DB)**
- Engine log shows **two "inserting audio chunk" lines** for the same file path.
- DB shows **duplicate transcription text** tied to the same `audio_chunk_id`.
- File on disk without DB row:
  - `...\\_db\\data\\Speaker (2- Realtek(R) Audio) (output)_2026-01-26_13-26-09.mp4`

**Conclusion**
- This is **not** the normal "latest chunk still processing" behavior.
- It is a **real bug** (likely chunk finalization / insert race), causing:
  - **Duplicate inserts** for one chunk
  - **Missing insert** for another chunk

**Next steps (deferred)**
- Inspect audio pipeline chunk finalization + DB insert logic.
- Consider a **unique constraint** on `audio_chunks.file_path` to prevent duplicate inserts.

## 2026-01-29 - Retrieval Strategy Decision (LanceDB)

**What was decided**
- Keep **Screenpipe** as the capture engine (OCR + audio + video chunks).
- Add **LanceDB** as the retrieval layer for LLM context (hybrid + multimodal-ready).
- Do **not** rely on raw Screenpipe search results for question answering.

**Why**
- Search failures were a **retrieval issue**, not an LLM issue:
  - Full-sentence queries + FTS AND logic missed relevant OCR.
  - Routelio UI OCR dominated the most recent results, drowning YouTube OCR.
- LanceDB provides a clean, controlled schema for memory search and future multimodal embeddings.

**Evidence**
- DB shows many OCR rows containing YouTube content, but top results are Routelio UI.
- Engine logs show FTS errors on punctuation (e.g., commas) and strict matching.

**Planned fixes**
- Build an ingestion job to mirror OCR/audio into LanceDB with metadata (app/window/time/URL).
- Group events by app/window + time blocks for coherent context.
- Add a **Context Preview** in LLM test view (query, top results, final prompt context).
- Add rolling retention: short-term raw video, long-term summaries + key frames.

**Files / Areas impacted**
- New LanceDB ingestion pipeline (Tauri or sidecar service).
- LLM test UI (context preview).
- Retrieval logic (query → LanceDB → context → LLM).
