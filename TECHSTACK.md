# TECHSTACK — what we build with

## 1) The Application (The Body)

**Desktop Framework:** Tauri (Svelte + TypeScript via Vite)

- **Role:** App shell + UI (dashboard, chat, settings, memory).

**Local Engine (Backend):** Rust capture + memory engine

- **Role:** Screen capture (UIA accessibility tree), ingestion, LLM context building. *(OCR + audio are in the plan, not yet live.)*

**Transport:** Tauri IPC (`invoke`) + events (UI <-> Local Engine)

- **Role:** Command/control + streaming status updates.

**Data:** SQLite (one file, WAL) — the engine's captures plus the timeline
- **Role:** the engine writes raw captures; the agent service turns them into a timeline searched with FTS5 (keyword, BM25). *(sqlite-vec was used for embeddings until Dec 2026 — removed with the unused pipeline, plans/08. LanceDB was evaluated and dropped in Feb 2026.)*

**OCR:** none. When we need it, Windows' built-in OCR (no Python sidecar). RapidOCR was removed in Dec 2026 (plans/07).

**Embeddings:** none today. Tier 2 memory will embed summaries (OpenAI or local — not decided).


**Skills Storage:** Skill Packs on filesystem + SQLite index

- **Role:** Each skill is a folder (`skill.json` / optional `skill.ts` + assets). SQLite indexes installed skills + versions + last run.

---

## 2) The Brain (The Intelligence)

> **Reality (Sept 2026):** The multi-model routing described below is the *target* design. What's actually wired today is a single model — **gpt-5.4-mini** (OpenAI) — driving both chat and the agent tool-loop in `pi-agent-service`. It replaced GPT-4o-mini, which hallucinated and rambled on large UIA trees. The DeepSeek/Qwen routing is future work.

**Coding & Logic:** Qwen3-Coder Flash + deepseekv3.2

- **Role:** Planning, coding, tool decisions, error fixing.

**Vision (“The Eyes” Model):** Qwen3-VL Flash + deepseekv3.2 (gonna consider this mostly) / Google Gemini 2.5 Flash lite (API)

- **Role:** Visual context understanding when needed (charts, graphs, complex layouts, or when accessibility data unavailable). Used as fallback for UI verification, not primary navigation method.

**Chat (“The Friend”):** DeepSeek-V3.2 (gonna consider this mostly) / currently **gpt-5.4-mini** (API)

- **Role:** Fast, human-style conversational layer (tone/personality).

for complex thinking required in case its not able to figure things out, deepseek r1 can be used.

Basically, deepseek for thinking, qwen 3 coder flash for coding related but since it doesnt have a thinking mode we can use deepseek to think first to recheck if the thinking of it is fine  we can use deepseek then do the coding work and finally qwen 3 vl flash for image,video , navigating in any device should be possible by it.

the reason why we are combining models/making them work together is to make it work better and at the same quality as plus versions. so its more cost effective to us too.

**Important Mechanism:** Model routing

- Use the right model for the right job (Chat vs Logic vs Vision) to control cost and keep speed high.
- The main challenge here will be building the "router" itself. You'll need a robust system that can reliably classify the user's intent and dispatch it to the correct LLM. For example, if a user says, "Explain this error on my screen," does that go to Vision (to see the error) or Chat (to explain it)? The answer is both. Your router will need to manage multi-step workflows that chain these models together. This is a non-trivial piece of software to build and maintain.

---

## 3) The Voice (The Senses) — Custom Engine

**Realtime Voice Sessions:** LiveKit Agents

- **Role:** Real-time duplex audio (interruptible), session management, streaming pipeline.

**Ears (STT):** Whisper v3 Turbo via Faster-Whisper (self-hosted)

- **Role:** Low-cost transcription, can run realtime + background transcription (lectures, meetings).

**Mouth (TTS):** CosyVoice (INT8 Quantized) self-hosted

- **Hosting:** serverless GPUs (optimized)
- **Optimization:** micro-batching (~10–50ms), quantization (INT8), warm on-demand pool for realtime, spot for non-urgent/background
- **Role:** Human-ish voice output at low cost.

---

## 4) The Hands (Action Layer)

**Browser Control:** Playwright

- **Role:** Reliable web automation + headless background browser tasks (doesn’t steal your real cursor).
- **Verification:** screenshot/DOM checks after steps.

**Desktop Control (Primary Method):** the engine's own hands — Rust, `uiautomation` crate, in `routelio-engine/src/hands/`

- **Status (Dec 2026):** Wired and working. `click_element` / `type_text` / `press_key` call the engine over HTTP (port 3041). *(Replaced Terminator for acting in Nov 2026; Terminator replaced the originally-planned nut.js.)*
- **Method:** Reads the UIA tree, gives elements refs, acts through UIA patterns (Invoke, Toggle, Value, …) in the background where it can, and uses real keys (`SendInput`) where it must — documents, shortcuts. Every action is read back and gets a verdict. Documents also report their formatting (TextPattern).
- **Why Primary:** 100x faster than vision, exact for text/buttons/formatting, far cheaper than screenshot analysis, and works without stealing the mouse.
- **`@mediar-ai/terminator`:** still used for one job, launching apps (`open_application`).
- **Note:** Windows-only; cross-platform desktop control is future work.

**Desktop Fallback (When Accessibility Unavailable):** Vision-based Computer-Use

- **Role:** For legacy/custom apps without accessibility labels, use screenshots + vision model + coordinate clicks/typing.
- **Implementation:** not built. The engine can already capture a window (`POST /screenshot`, plan 06) but nothing uses it yet. Note from plan 06: gpt-5.4-mini judged bold vs plain wrong ~1 in 4 from screenshots, so vision is a fallback for apps with no tree, not a checker.

**Shadow Mode (“Teach Once → Repeat”):**

- Records your demo (events + screen state) → converts into Skill steps + inputs + checks → replays later with verification.

---

## 5) Infrastructure (The Glue)

**Orchestration (Agent Loop):** ReAct-style loop (See → Think → Act → Verify)

- **Implementation:** State machine / graph runner in the local engine (LangGraph-style orchestration is fine, but keep it in the same runtime).
- **Role:** Handles retries, branching, tool calls, verification, stop/ask-user rules.

 You can still borrow *ideas* from LangGraph without the overhead.

**Job Runner (Background Work):** Local job queue backed by SQLite

- **Role:** Run tasks while the user does other things; resume after restarts.

**Safety Layer:** Permissions + audit logs

- **Role:** read-only mode, approval gates for risky steps (logins/deletes/payments), full action log.



### Extra considerations

- alibaba model studio
- qdrant or chromadb
