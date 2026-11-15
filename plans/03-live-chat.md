# Plan 03 — Live Chat

> **Goal:** make the Chat view real. Today it renders a hardcoded fake
> conversation about setting up Next.js, and the only working surface is a
> developer test panel. After this, you talk to the agent in the actual product
> and **watch each step as it happens** instead of waiting in silence for a blob.

**Status:** ✅ the goal — a real Chat with a live feed — shipped Nov 2026 by the other route this plan's parking note suggested: Chat has its own SSE connection to the agent and `pi_agent.rs` was not changed (see [`docs/fable-run.md`](../docs/fable-run.md)). History: step 1 built then **reverted at 🟡 checkpoint 1** (Sept 19) — not because it failed, but to establish a clean baseline first; see *Checkpoint 1 log* below · **Depends on:** [01](01-action-layer.md) (the tools), [02](02-live-read.md) (fresh reads) · **Unlocks:** judgeable action-layer work; the live action feed the README promises; every proactive feature later

---

## Why this first

The backend is strong enough now, which it wasn't when the UI was stubbed out.
But the thing that decides the order is **visibility**:

When a click silently fails today — disabled button, wrong window — the agent
says *"I clicked it!"* and nothing on screen contradicts it. The next work we
want to do is exactly that reliability problem, and it's very hard to fix what
you can't watch. This is the cheapest way to make those failures visible, and
most of it already exists.

README section F calls this out directly: *"Live action feed: shows every
click/type decision."*

## What already works (don't rebuild it)

- **The agent service already streams.** `server.ts` subscribes to every
  `AgentEvent` and writes it out as an SSE `agent_event`. **No changes needed
  here.**
- **The Chat UI shell already exists** — message rendering, `ActionBlock`,
  `PlanPanel`, `SessionSidebar`, ask/act toggle. It's just wired to fake data.

## What's actually missing

1. **Rust buffers the whole response.** `pi_agent.rs` calls
   `response.text().await`, waits for the entire body, then keeps only the
   `done` event. Every `agent_event` is discarded — its own comment says
   *"skip for now, could forward as Tauri events later"*.
2. **Nothing forwards events to the frontend.** There is no `emit` or `listen`
   anywhere in the codebase.
3. **`Chat.svelte` never calls the backend.** Its messages are literals.

---

## The one rule: this change is purely additive

**Nothing about what the model receives or returns may change.** Not the
system prompt, not the tools, not the pre-attached screen summary, not the
`done` message. We are only reading the same stream earlier and showing more of
it.

**Why this rule exists:** the founder recalls trying something like this before
and answer quality getting worse. There's no trace of it in the code, so it was
fully reverted — and it may actually have been the *live capture-on-demand*
attempt, which is a different layer and did genuinely degrade answers on
virtualised apps. Either way: if answer quality moves at all during this plan,
that's our bug, and checkpoint 1 exists to catch it before any UI work starts.

---

## Tech

**Files this plan touches — and no others:**

```
apps/desktop-svelte/src-tauri/Cargo.toml       add reqwest "stream" feature
apps/desktop-svelte/src-tauri/src/pi_agent.rs  stream + emit events
apps/desktop-svelte/src/lib/tauri.ts           event subscription helper
apps/desktop-svelte/src/components/views/Chat.svelte        real messages
apps/desktop-svelte/src/components/views/chat/ActionBlock.svelte  render steps
```

**The gotcha:** `reqwest` is currently declared with
`default-features = false, features = ["json", "rustls-tls", "blocking"]` —
**no `stream` feature**, so `bytes_stream()` isn't available. Add it.
`futures = "0.3"` is already there for `StreamExt`.

**Shape of the change in `pi_agent.rs`:** read `bytes_stream()`, keep a line
buffer across chunks, parse SSE events as they complete. On `agent_event`,
`app.emit("agent-event", ...)`. On `done`/`error`, return **exactly what it
returns today** so `agentChat`'s contract is unchanged.

**Build note:** this is the Tauri backend — `npm run tauri dev` rebuilds it.
The Rust *engine* is a separate build and isn't touched here (`claude.md`).

---

## Steps and checkpoints

I stop at each 🟡, show you, and we don't move on until you're happy.

1. **Stream without changing anything visible.** Swap `.text()` for an
   incremental read in `pi_agent.rs`. Still return the same final message.
   Nothing in the UI changes yet — that's the point.
   *(Built once and reverted — see the checkpoint 1 log. Re-apply when the
   baseline question is settled; the diff was 2 files and is easy to redo.)*
   - 🟡 **Checkpoint 1 — did anything get worse?** Ask 3-4 of your usual
     questions in the Widget panel ("what's on my screen", "what time is the
     terminal showing right now", one multi-step action). Same answers as
     before? If anything is off, we stop and roll back here, before any UI work.
2. **Emit the events.** Forward each `agent_event` as a Tauri event. Still
   nothing listening — verify in the console that they arrive, in order.
3. **Wire `Chat.svelte` to the agent.** Delete the fake conversation, send real
   messages through `agentChat`, render the reply.
4. **Render the live feed.** Each tool call appears as it happens — what it
   called, with what arguments, what came back — using the existing
   `ActionBlock`.
   - 🟡 **Checkpoint 2 — can you watch it work?** Say *"open Notepad and type
     hello"*. Do the steps appear one at a time in the right order, and does a
     failed step look different from a successful one?
5. **Handle the unhappy paths.** Agent not started, agent stopped mid-answer,
   `error` event, the 120s timeout.
   - 🟡 **Checkpoint 3 — does it fail honestly?** Stop the agent mid-answer. You
     should get a clear message, not a hang or a blank panel.

**My own testing at each step:** `cargo check` on the Tauri crate, TypeScript
compiles, the app launches, and I run each flow myself before showing you.

---

## Done when

- [ ] The same question asked in the Widget panel and in Chat gives the same answer
- [ ] A multi-step task shows its steps one at a time, as they happen
- [ ] A failed or empty tool result is visibly different from a successful one
- [ ] Agent stopped / error / timeout → a clear message, never a hang or blank screen
- [ ] The Widget debug panel still works, unchanged
- [ ] The diff touches only the five files listed above — nothing in
      `pi-agent-service/`, `routelio-engine/`, or any tool

## Not in this plan

Brain · Rewind · real session history (the sidebar stays mocked) · the plan
panel (stays mocked or hidden) · the mic button · making the ask/act toggle do
anything · making Chat the default view · token-by-token text streaming.

Each is its own plan if we want it.

## What could go wrong

| Risk | Handling |
|---|---|
| Answer quality changes | Checkpoint 1 catches it before any UI work. The additive rule means there's nothing that *should* affect it — if it does, roll back step 1 |
| Event flood — a big UIA tree result floods the feed | Show a summary line per tool call, expandable. Don't dump tree text into the chat |
| Long tasks hit the 120s timeout | Out of scope to fix, but it must show as a clear timeout message, not a hang |
| Half-real UI is confusing — live chat next to a fake plan panel | Hide the mocked panels rather than leaving them showing fake data |

## Open questions

1. **Does the event stream carry partial assistant text?** If pi-agent-core
   emits text deltas, showing them is nearly free. If not, skip it — not worth
   building for this plan.
2. **One conversation or many?** Staying on `conversationId: "default"` unless
   you want otherwise; real sessions are their own plan.
3. **Does Chat replace the Widget panel eventually?** Not now — keeping the
   debug panel is deliberate.

---

## Checkpoint 1 log — 19 Sept 2026

Step 1 was built, compiled clean, and was **reverted before being tested**, at
the founder's call: a PowerShell live-read test looked bad, and he wanted to
re-test the untouched baseline before trusting anything I'd changed. Correct
instinct — the change was unproven, and reverting costs nothing.

**The revert is complete.** `pi_agent.rs` and `Cargo.toml` are byte-identical to
before, no `StreamExt` / `bytes_stream` / `"stream"` anywhere.

**What the test transcript actually shows** (`docs/archive/output.md`) — worth
settling before re-applying:

| Question | Result |
|---|---|
| "what time is the powershell terminal showing right now?" | ❌ *"I can't see a PowerShell window in the currently visible windows"* |
| "yes check and tell" | ❌ same — offered Routelio's own Last Sync time instead |
| "windows powershell mate" | ✅ **"It's showing 19:06:39"** — response timestamped 19:06:40 |

That third answer is one second off the response time, on a window that was
never focused. The engine only captures the *foreground* window every 2s, so a
stored read could not have produced it. **Live capture worked.**

**So the bug isn't live read — it's window discovery.** The model decides
whether a window exists from the pre-attached window list, and "powershell
terminal" didn't match. It concluded the window wasn't there and never attempted
a live capture. Once given the exact title ("windows powershell"), it worked
first try.

Candidate for its own plan: fuzzy/partial window-name matching, or letting a
failed lookup fall back to trying anyway rather than reporting "not visible".
