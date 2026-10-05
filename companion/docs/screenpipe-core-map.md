# Screenpipe Core Extraction Map (Draft)

Goal: identify **only the modules we want to reuse** from Screenpipe and ignore everything else (marketplace, pipes UI, etc.).

Source repo (reference only): `my-own-research/github-repo-ideas/screenpipe-repo/screenpipe`

## Keep (core capture stack)

| Module | Path | Purpose (from Cargo deps / name) | Keep? | Notes |
| --- | --- | --- | --- | --- |
| screenpipe-core | `screenpipe-core` | Core capture + utilities, ffmpeg sidecar, model download helpers | ✅ | Has OS‑specific deps, ffmpeg sidecar, HF hub. |
| screenpipe-vision | `screenpipe-vision` | OCR + screen capture; uses Windows OCR + Tesseract | ✅ | Depends on events + db + integrations (may decouple). |
| screenpipe-audio | `screenpipe-audio` | Audio capture + STT (whisper) + VAD | ✅ | Heavy deps (whisper, ort); ensure we really need all. |
| screenpipe-db | `screenpipe-db` | SQLite storage + migrations + vector search | ✅ | Likely needed for local storage/index. |
| screenpipe-events | `screenpipe-events` | Event bus / pub‑sub for internal signals | ✅ | Used by vision/audio. |

## Optional (decide later)

| Module | Path | Purpose | Keep? | Notes |
| --- | --- | --- | --- | --- |
| screenpipe-server | `screenpipe-server` | Local API server + orchestration | ✅ | Keep as long‑term engine layer; Tauri will talk to it. |

## Drop (not needed for Routelio)

| Module | Path | Reason |
| --- | --- | --- |
| screenpipe-app-tauri | `screenpipe-app-tauri` | Full UI/marketplace app not aligned with Routelio. |
| pipes | `pipes` | Marketplace/pipe store system we are not building. |
| screenpipe-js | `screenpipe-js` | JS SDK for pipes/marketplace. |
| screenpipe-integrations | `screenpipe-integrations` | External integrations; avoid extra surface area. |
| content | `content` | Docs/assets for Screenpipe marketing. |

## Next step (when ready)
- Confirm which **optional** modules we keep.
- Extract only those crates into `companion/services/engine` (or a new Rust workspace).
- Remove any marketplace/pipe dependencies during extraction.

## Integration Plan (Tauri ↔ Server)
1. **Spawn** `screenpipe-server` from the Tauri backend on app start.
2. **Health check** via localhost (HTTP) to confirm engine is ready.
3. **Start/Stop** commands call server endpoints, not OS APIs directly.
4. **Shutdown** server cleanly when the Tauri app exits.

## Dependency Upgrade Plan (Keep Now → Bump Later)

**Keep pinned for now (compatibility sensitive)**
- `candle*` (git rev)
- `hf-hub` (git patch)
- `whisper-rs` (git rev)
- `cpal` (git master)
- `ffmpeg-sidecar` (git dependency)

**Bump later (once engine builds & tests pass)**
- `tokio` (1.15 → latest 1.x)
- `reqwest` (0.12.12 → latest 0.13.x)
- `tracing-subscriber` (0.3.19 → latest 0.3.x)
- `tokenizers` (0.21 → latest 0.22.x)

**Why**
- The pinned deps are tightly coupled to audio/vision/LLM pipelines.
- We first stabilize the engine, then upgrade “safe” infra deps in a focused pass.
