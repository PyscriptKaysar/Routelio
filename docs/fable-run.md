# Fable free run — critique, plan, log

Branch `exp/fable-free-run`, started 15 Nov 2026. Written before building; the
log at the bottom is updated as work lands.

---

## 1. Honest critique

**Would people use this today? No.** Not because the idea is wrong, but because
the one thing that separates Routelio from a chatbot — *it acts inside your
apps* — can't be trusted and can't be watched.

What's weak, in order of how much it costs:

1. **Actions lie.** `click_element` clicks a greyed-out button, Windows reports
   the click as delivered, and the agent says "Done". `type_text` and
   `press_key` return nothing to check against. One confident false "saved it"
   and a business user is gone for good.
2. **Actions hijack the machine.** Terminator moves the real cursor and takes
   focus. You can't work while it works, so it isn't a teammate — it's a
   screensaver that types. Every pixel-based competitor has this problem too;
   we have the one architecture that doesn't need to.
3. **The model aims by guessing.** It reads a tree, then *writes a selector
   string* (`name:Save && role:Button`) that a different library re-resolves
   against a different walk of the tree. Two walkers, a fuzzy match, a 5s
   timeout. Seeing and acting aren't connected.
4. **There is no product.** The only wired view is a developer panel. Chat, Hub,
   Brain and Rewind render fake data — a fake Next.js conversation, fake Jira
   syncs. Nobody but the founder can use it.
5. **Memory keeps the first 4 KB** of each capture, which is navigation. Real,
   measured, and small to fix — but it isn't why someone would or wouldn't adopt.

What's good, and worth building on:

- **Accessibility tree first** is the right bet. It's structured, free, private,
  and — the part not yet exploited — *directly actionable without input
  devices*. UIA patterns (Invoke, Value, Toggle, SelectionItem, ExpandCollapse)
  operate a control in a background window with no mouse and no focus.
- The engine's walker and filters are tuned and fast; live capture works.
- The memory timeline is honest and cheap (zero API cost on the read path).
- The docs are unusually candid about what failed. That made this critique easy.

## 2. What I'll do, and why

**One thing: hands you can trust and don't have to watch — but can.**

> Ask Routelio to do something. Keep using your PC. Watch each step land, with
> the truth about whether it worked.

That is one vertical slice through three layers:

**A. The engine grows hands** (`routelio-engine/src/hands/`). The process that
sees becomes the process that acts, so the element the model looked at is the
exact element that gets operated.
- `POST /snapshot` — live tree where every node carries a stable ref (`e12`),
  plus disabled / offscreen / checked / selected / expanded state.
- `POST /act` — act on a **ref**, not a guessed selector. Pattern-first
  (Invoke → Toggle → Select → ExpandCollapse → default action), so the default
  path uses **no mouse and no focus**. Pre-checks refuse dead elements. After
  acting it re-walks the window and returns what changed.
- Every action ends in exactly one of: `ok` (verified effect), `no_effect`
  (delivered, nothing changed), `refused` (disabled / stale / read-only),
  `failed`. There is no "probably fine".
- When a control has no usable pattern (raw keystrokes), it falls back to real
  input **politely**: waits for you to pause, takes the foreground, acts, gives
  the foreground back, and says it did.

**B. The agent uses them.** Tools take refs. The system prompt describes what
the tools really return, and tells the model to relay `refused` / `no_effect`
as they are. Terminator stays only for launching apps.

**C. Chat becomes real**, with the live action feed README §F promises: each
step as it happens, with a verified / no-effect / refused badge and a
"background" or "took focus" marker. Background work is invisible by
definition, so the feed isn't decoration — it's what makes acting behind your
back acceptable. Per the note in `TASK.md`, Chat gets its own connection to the
agent and `pi_agent.rs`'s validated path is left alone.

Why this over the alternatives: it closes pain points 1, 2 and 3 with one
mechanism, it's the prerequisite `plans/04` and Shadow Mode both name
("a recorded workflow you can't verify is worthless"), and it plays to the
exact thing the accessibility tree is uniquely good at. A competitor reading
pixels cannot ship "works in the window behind you".

This supersedes `plans/04-honest-actions.md` (same goal, done at the engine
level instead of through Terminator's diff flag) and absorbs the useful half of
`plans/03-live-chat.md`.

## 3. What I'm choosing not to do

- **Voice, Shadow Mode, skills, Coach mode, OCR/vision route, Playwright,
  virtual desktops.** Each is its own project; none matters until acting is
  trustworthy.
- **Memory Tier 2 / embeddings.** Not the adoption blocker. (The 16 KB cap fix
  from `TASK.md` only if there's time left at the end — it's small.)
- **Wiring Hub / Brain / Rewind / Settings.** One real view beats five
  half-real ones.
- **Approval gates and undo.** Needed for Autopilot, and the natural next step
  once outcomes are honest — but a gate in front of an action that lies is
  theatre.
- **Replacing the model or the agent framework.** gpt-5.4-mini + pi-agent-core
  are fine; the failure was in the hands, not the brain.

## 4. Decisions made along the way

*(appended as they come up)*

## 5. Log

*(appended as work lands)*
