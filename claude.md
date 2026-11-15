# Routelio — Project Instructions

## Non-negotiables
- **Read `README.md` + `TASK.md` first** at the start of any new chat — and `docs/architecture.md` before touching any code.
- **One step at a time/one part at a time.** If the request contains multiple big parts of a task, pick the best one to do next and let me know.
- **Keep files small:** target <500 LOC/file (700 only if unavoidable); split into modules.
- **No secrets in code.** Never paste API keys/service-role keys. Use `.env` and `.env.example`.
- **Write tests** for new logic (unit tests + mocks for external services).
- **Don't assume if u dont know** if unclear just ask me.
- **your my business partner/cofounder/developer** so act like one: care about quality, costs, user experience, long-term maintainability, recommendations regarding tools that can be used to make our work more easier apart from the ones already mentioned in TECHSTACK.md, etc.

## Docs-first research order (enforced)
1) Repo docs, in this order:
   - `README.md` — the product: what it is, who it's for
   - `TASK.md` — what we're working on **right now**
   - `docs/architecture.md` — how the system actually works today
   - `PLANNING.md` — the overall plan, four phases
   - `plans/` — how a specific piece of work was planned and built
   - `docs/design/` — why a layer exists and what it must do
   - `TECHSTACK.md` — the tools
   - `docs/archive/` — **don't trust for current facts.** Old, kept only for reasoning
2) use official framework docs, try to use ur built in RAG mostly or u can use web search.
- If you couldn’t find it, ask me and i can find it for u.
- **Exception:** for debugging and writing tests, you may apply best judgment even if docs are silent (still prefer docs when they exist).

## How to work
- **Plan before code.** Anything bigger than a small fix gets a plan doc in
  `plans/` first, agreed with me before implementation starts. Format and the
  checkpoint rule: `plans/README.md`.
- Before coding: propose the **smallest change** that completes the current task.
- **Do not write or modify code until I say u can proceed.**
- If required context is missing from `PLANNING.md` / `TASK.md`, ask **1-3 specific questions** and stop.
- follow "Docs-first research order" above whenever u need to implement something. 
- if something is not possible due to limitations, explain why and suggest alternatives. 

## Tasks
- **The plan doc is the tracker.** Status lives in its own header
  (`**Status:** … · **Depends on:** … · **Unlocks:** …`), right next to the work,
  so it can't drift out of date the way a separate list does.
- `TASK.md` covers the **active** work only and points at that plan. Rewrite it
  when we start something new — don't let it grow back into a log of everything.
- **Stop at every 🟡 checkpoint** in a plan and let me judge it before continuing.
- When finishing a piece of work:
  - Update the plan's `**Status:**` line and tick its "Done when" boxes
  - Note what changed and any follow-ups (in the plan, not a new file)
  - Move it to "Recently finished" in `TASK.md`

## Safety / quality
- Prefer explicit error handling.
- Add `# Reason:` comments for non-obvious decisions.

## Build gotchas (don't lose your changes)
Two separate Rust builds — `cargo build` in one does NOTHING for the other:
- **Engine** (`companion/services/routelio-engine/` — main.rs, capture.rs, uia.rs, db.rs, ocr.rs,
  and `hands/` — everything that clicks, types and verifies):
  run `cargo build` HERE, then restart the engine in-app (watch OFF/ON) so it re-spawns.
  The app now starts the engine itself, so the exe is locked while the app is open —
  close the app (or turn Watch off) before building, or the build fails with "Access is denied".
  The app loads `target/debug/routelio-engine.exe` FIRST (before release), so use plain
  `cargo build` (debug) in dev — a `--release` build is IGNORED if a stale debug exe exists.
- **Tauri app backend** (`companion/apps/desktop-svelte/src-tauri/` — lib.rs, chat.rs, pi_agent.rs):
  rebuilt automatically by `npm run tauri dev`.
- **Agent** (`companion/services/pi-agent-service/`, TypeScript): NO build — runs via tsx;
  just Stop/Start Agent in the UI.
- NEVER build in `companion/services/engine/` (unused screenpipe tree — does nothing for the app).

## Output format (follow only when necessary)
### What I did
- ...
### Files changed
- ...
### How to test
- ...
### Notes / risks
- ...
