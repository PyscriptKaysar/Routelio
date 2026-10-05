# PLANNING — the overall plan

The product in four phases. What Routelio must become, in the order it gets
built. Written against the stack we actually use: **Tauri (Svelte) + a Rust
capture engine + a Node.js Pi Agent service**, with **sqlite-vec** for semantic
memory and **`@mediar-ai/terminator`** for desktop actions.

This is the long view. What we're building *right now* is in [`TASK.md`](TASK.md),
and each piece of work gets its own doc in [`plans/`](plans/).

| Phase | What it is | Status |
|---|---|---|
| **1 — The Engine** | The robot: see, speak, click | mostly done — voice not started |
| **2 — The Skills** | Shadow Mode: watch once, repeat forever | not started |
| **3 — The Multi-Tasker** | Background work that doesn't steal your mouse | not started |
| **4 — The Brain** | Memory and teaching | memory partly done |

---

# Phase 1 — The Engine ("The Puppet")

**Goal:** a desktop app that can *see* your screen, *speak* with you, and *act*
on what it sees. No background jobs, no shadow mode — just the core loop.

## Eyes — see the screen ✅

- **Primary: the accessibility tree (UIA).** The Rust engine walks the
  foreground window's UIA tree every 2s, diff-gated to skip unchanged screens,
  into SQLite. Structured, <100ms, private, and directly actionable.
- **Live read on demand.** The agent can ask the engine to capture a named
  window *right now* (`POST /capture`, port 3041) when the question means "right
  now" — see [`plans/02-live-read.md`](plans/02-live-read.md).
- **Window context.** Visible-window list (app, title, bounds) → `frame_context`.
- **Still to come:** the OCR route (dense text off pixels — PDFs, scans) and the
  vision-model route (video, slides, diagrams). Both deferred; see
  [`docs/design/vision-layer.md`](docs/design/vision-layer.md).

## Hands — act on the screen ✅

- **`@mediar-ai/terminator`** (Node SDK, UIA-based) drives the desktop.
- Tools: `open_application`, `click_element`, `type_text`, `press_key` —
  see [`plans/01-action-layer.md`](plans/01-action-layer.md).
- **Element resolution:** the agent reads the UIA tree, finds the element by
  name/role, and Terminator invokes the UIA pattern, falling back to coordinates.
- **Still to come:** reliability. Verify-after-action, disabled-button handling,
  activate-before-act. The Calculator smoke test stumbled on all three.

## Voice — talk instead of typing ⬜

Not started. The plan:

- **Realtime session layer:** LiveKit Agents for duplex audio with barge-in —
  you must be able to interrupt it mid-sentence.
- **Ears (STT):** Whisper v3 Turbo via Faster-Whisper, self-hosted.
- **Mouth (TTS):** CosyVoice (INT8), self-hosted on serverless GPUs.
- **Test:** say "look at this error" → transcribed → screen read → spoken reply.

## The demo ⬜

- **Ghost cursor:** a visible dot showing where the agent thinks the mouse is,
  so you can see it think before it acts.
- **The one-task challenge:** open VS Code, say "install React", and it finds the
  terminal, clicks it, types `npm install react`, hits enter, and says "done."

---

# Phase 2 — The Skills ("Shadow Mode")

**Goal:** turn the agent from a puppet that follows orders into a student that
learns a workflow by watching you do it **once** — the invoice-entry problem.

## The Recorder — capture the lesson

Global input listener capturing clicks, keystrokes, hotkeys and scrolls. On every
event, snapshot: the active window's screenshot, its metadata (title, app), its
bounds (for DPI and replay), and the **UIA element** under the cursor when one
exists — the element is far more reliable than the pixel.

## The Skill Compiler — generalise it

Raw clicks aren't a skill. Feed the recording to a model and turn it into one:

- **Grounding:** what UI element was this click, and how do we find it again?
  Prefer the UIA hint when it exists; fall back to a visual target.
- **Variable extraction:** hardcoded values become inputs — `INV-2024-001` →
  `{{invoice_number}}`, `1500` → `{{amount}}`.
- **Output:** a Skill Card — an ordered list of targeted steps plus an assertion
  that the work landed ("a 'Saved' message appears").

## The Replayer — run it, and survive UI changes

**Never replay raw coordinates.** Resolve each target fresh: UIA first, vision
second. Verify after every step. If a target has moved or changed, ask the vision
model whether it can see something equivalent — and if so, **update the Skill
Card** so the next run works.

## The Skill Library

A page listing saved skills: name, last run, success rate, a Run button, and a
form for its variables. Plus batch runs — feed it a CSV and it runs once per row.

**The test that matters:** record one invoice being entered into the steel
business's app, compile it, then feed it five rows and watch it do them.

---

# Phase 3 — The Multi-Tasker (Background Work)

**Goal:** stop the agent stealing your mouse. Right now you can't work while it
works. It needs somewhere else to do its job.

## Headless browser

Playwright for web tasks — it drives a real browser engine with no visible window
and no cursor theft. The orchestrator routes: "go to this site and get X" →
Playwright; "click this thing on my screen" → desktop control.

Even headless, stream its screenshots into the action feed — the user has to be
able to peek at what it's doing or they won't trust it.

## Desktop apps in the background

Genuinely hard on Windows without a VM. Two approaches, in order of preference:

1. **Virtual desktop:** move the target app to a second Windows desktop and work
   there.
2. **The take-turns protocol:** if it can't be hidden, then the moment you touch
   the mouse the agent pauses instantly, and resumes when you've been idle a few
   seconds. Not as good, but it never fights you for the cursor.

## The job runner

A SQLite-backed job queue: "research competitor X" goes on the queue, runs in the
background, survives a restart, and pings you when it's done or needs a decision.

---

# Phase 4 — The Brain (Memory & Teaching)

**Goal:** turn a worker into a teammate — one that remembers you, and that helps
you learn instead of doing your thinking for you.

## Memory ✅ (partly)

- **Built:** semantic memory over screen captures — UIA trees chunked, embedded
  (`text-embedding-3-small`) into sqlite-vec, searched as a hybrid of vector and
  keyword (BM25). That's the `search_memory` tool.
- **Still to come:** remembering *you* rather than your screen — preferences,
  projects, how you usually work. And **project zones**, so study memory and work
  memory don't bleed into each other.
- **Later:** local embeddings, so "your screen never leaves your machine" is
  literally true.

## Teacher mode ⬜

In Coach mode the agent **stops before the final step** and asks a question
instead of just doing it: *"It's a missing dependency. Which command installs
packages?"* Correct → it executes. This is the anti-"makes you dumb" feature from
the README, and it needs a "just do it" escape hatch or it becomes unbearable.

## The note-taker ⬜

Listen to system audio, not just the microphone, so it can watch a lecture with
you — reading the slides visually while hearing the words — and draft notes as it
goes. Then quiz you on them afterwards.

---

# What isn't in any phase yet

**The Attention layer** — the thing that watches continuously and decides
*whether what it saw is worth saying*. It's the biggest single gap between "a
chatbot with screen access" and "something sitting next to you", and it isn't
part of the eyes: seeing and judging-when-to-speak are different jobs. See
[`docs/design/vision-layer.md`](docs/design/vision-layer.md) Part 2 — it needs
its own plan.
