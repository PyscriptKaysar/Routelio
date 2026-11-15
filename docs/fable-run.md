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

---

## 4. Decisions made along the way

| Decision | Why |
|---|---|
| **Hands live in the Rust engine**, not in Node via Terminator | One walker for seeing and acting, so a ref is the element. In-process UIA is ~0.5s per verified action. Terminator stays for launching apps only. |
| **Refs keyed by UIA runtime id, repaired by position** | Runtime ids are stable for real controls, but list rows / combo parts get a new one every walk in Win32/WinForms. Without the repair (`hands/identity.rs`) refs died between look and click, and a click that did nothing showed a diff. |
| **`AutoSetFocus = false` on a `CUIAutomation8` client** | The single finding everything else rests on — see the log. |
| **Real buttons are clicked with a posted `BM_CLICK`**, not `Invoke` | `Invoke` blocks while a modal dialog is open, and the app is unreadable for that whole time. |
| **Six verdicts, not a boolean** — `ok`, `unconfirmed`, `sent`, `no_change`, `refused`, `failed` | "Nothing changed" is an observation, not proof of failure (press 9 when the display already shows 9). Calling it `no_effect` would have been a guess; the agent is told what was seen. |
| **`type_text` appends by default** | Replace is destructive. A model that forgets a flag should add a line to a document, not erase it. |
| **Ambiguous window names are refused** | Found the hard way — see the log. Acting on the wrong window is the worst outcome available. |
| **Keystrokes borrow the foreground and give it back** | They can't be delivered in the background. The engine waits for a 0.7s pause in the user's input (refuses after 6s), takes focus, acts, restores focus and cursor. Always reported. |
| **Chat connects to the agent directly** (SSE), `pi_agent.rs` left alone | What `TASK.md` asked for. The dev panel's path is unchanged. |
| **Engine and agent start with the app** | A product that needs two hidden toggles before it answers isn't one. Both are now stopped on exit too. |
| **`windows` crate 0.61 → 0.62** | `uiautomation` already pulled in 0.62; one version instead of two, and needed for `IUIAutomation2`. |
| **Tests run against a scratch database** | `_db/` was never touched, despite permission to. |
| **16 KB memory cap** (was 4 KB) | One constant, already measured in `TASK.md`. Included because it was free; nothing else in memory was touched. |

## 5. Log — what happened, including the dead ends

**1. The engine grew hands and they worked first time on Calculator** —
7 × 6 = 42 by ref, disabled "Memory recall" refused. Then the tests against
real apps started finding things no unit test would have.

**2. Every "background" action pulled its window to the front.** Not my code:
UI Automation sets focus to the target on every control-pattern call by
default (`IUIAutomation2::AutoSetFocus`). The `uiautomation` crate creates the
old `CUIAutomation` class, which doesn't expose the switch; `CUIAutomation8`
does. With it off, Invoke / SetValue / Toggle / Select all operate a window
behind others — Win32, WinForms, UWP and WinUI alike. *This is the finding
that makes Phase 3 ("the Multi-Tasker") mostly unnecessary for native apps:
no virtual desktop, no VM.*

**3. A click that did nothing was reported as "the window changed".** In
WinForms, list rows and combo parts come back with new runtime ids on every
walk, so each look "removed" four rows and "added" four identical ones.
Fixed by re-attaching refs by parent + role + name/position.

**4. Dead end — a helper process for blocking calls.** `Invoke` on a button
that opens a modal dialog doesn't return until the dialog closes. I assumed
the block was per client process (a second process could read the dialog in
90ms) and built a child-process invoker with element paths. It didn't help:
while the call is pending the app is opaque to *every* UIA client; the second
process had only been seeing bare window text. Deleted it. The real fix was
six lines — post `BM_CLICK` to the button instead, which returns immediately
and leaves the dialog readable. Non-button controls that open modal dialogs
(WinForms toolbars, some menus) can still block; that case is reported as
"still busy" rather than hidden.

**5. Old element pointers lie.** On WinForms a pointer taken before a click
keeps reporting the pre-click state, so a checkbox that had flipped was
"unconfirmed". Postconditions are now checked on the element the *new* walk
found for the same ref.

**6. The agent filled in the wrong form and said "done".** The best catch of
the run, and only the end-to-end test with the real model found it. Asked to
fill in "Routelio Test Form", the model named it by its app ("Windows
PowerShell"); two windows belonged to that app; the engine picked the one on
top. Intermittent — it passed 2 runs in 3. Now the best *kind* of match wins
and a tie is refused with the candidate titles (`hands/window.rs`). The model
recovers on its own in one extra call.

**7. "I can't see that window"** — with 17 windows open. `list_windows` and
the pre-attached summary read a stored list capped at 12. Both now ask the
engine live.

**8. Chat.** Wired with an action feed. Used the engine's own hands to drive
the app's UI for testing (it reads its own WebView fine).

### Verification

Everything below was run, not assumed.

| What | Result |
|---|---|
| Engine unit tests (`cargo test`) — diff, ref repair, window choice, key parsing, verdict rules | 41 pass |
| Agent unit tests — result formatting, tree formatting, UI event trimming | 3 suites pass (+ the 3 existing ones) |
| Frontend (`npm test`) — SSE parser, verdict→colour reducer, escaping markdown | 26 pass |
| `tests/smoke-hands.ts` — real windows; each step checked against a fresh tree read; foreground + cursor asserted unmoved | 30/30 |
| `tests/e2e-agent-actions.ts` — real model, real windows | 14/14, three runs in a row |
| Real apps, by hand | Calculator (UWP) and Notepad (Win11) both operated behind another window; Notepad takes text in the background |
| The app itself | Screenshots in [`fable-run/`](fable-run/) |

![Calculator driven in the background](fable-run/02-calculator-in-background.png)
![A disabled button and a no-op click, reported as such](fable-run/03-refused-and-no-change.png)
![A keyboard step borrows focus and says so](fable-run/04-keyboard-step-took-focus.png)

---

## 6. What changed

- **The engine acts.** New `routelio-engine/src/hands/` (≈2,300 lines, 9
  files, all under 500): `/snapshot`, `/act`, `/keys`, `/release`, `/windows`,
  `/desktop` on the existing port 3041.
- **Actions run in the background** — no cursor movement, no focus change —
  for anything with a UIA pattern. Verified by test, not claimed.
- **Actions tell the truth.** Disabled, read-only and stale targets are
  refused; a delivered click that changes nothing is `no_change`; every result
  lists what changed in the window.
- **The agent acts by ref.** `click_element` / `type_text` / `press_key` /
  `open_application` rewritten; system prompt rewritten to match
  (`src/system-prompt.ts`). Wrong-window guessing removed.
- **Chat is real**, is the default view, and shows each step live with its
  verdict and whether it took focus. Engine and agent auto-start and are
  cleaned up on exit.
- **Memory keeps 16 KB per capture** instead of 4.

## 7. How to run it, and what to try

```
# once, after pulling this branch
cd companion/services/routelio-engine && cargo build      # debug — see claude.md
cd companion/apps/desktop-svelte && npm install

# run
cd companion/apps/desktop-svelte && npm run tauri dev
```

The app opens on Chat and starts everything itself; wait for
"Ready · watching your screen". Then, **with some other window in front**:

1. *"Open Calculator and work out 128 × 46"* — watch the steps land while
   your cursor stays where it is.
2. Put text in a Notepad tab and ask it to add a line. Your focus doesn't move.
3. Ask it to click something greyed out (Calculator's *Memory recall* with
   empty memory). It should say it couldn't.
4. Open two windows of one app and name only the app. It should ask which.
5. Ask it to *press* a key somewhere — that step shows "took focus", and your
   window comes back.

Tests:

```
cd companion/services/routelio-engine  && cargo test
cd companion/apps/desktop-svelte       && npm test
cd companion/services/pi-agent-service && npx tsx tests/test-action-format.ts
# these two need the engine running (the app open, or the exe started by hand)
cd companion/services/pi-agent-service && npx tsx tests/smoke-hands.ts
cd companion/services/pi-agent-service && npx tsx tests/e2e-agent-actions.ts   # a few cents
```

## 8. What's unfinished or risky

- **"verified" means the step took effect, not that the goal is right.** I
  watched the model compute 17 × 23 on a calculator that still held `1 + 2 +`
  from an earlier run; every click was verified and the answer was 460. The
  hands were honest; the plan was wrong. Nothing checks the *task*.
- **Not tested: browsers.** Chrome/Edge expose patterns and should work in the
  background, but I ran nothing against a web page beyond the app's own
  WebView. Web is where trees are biggest and slowest. Treat as unproven.
- **Speed on big windows.** Each action walks the window before and after
  (~0.5s on small apps). VS Code is ~5s per walk. UIA cache requests would cut
  this several-fold; not done.
- **A window that changes by itself** (clock, terminal, video) makes any click
  look like it "changed something". The verdict can be wrong in the
  optimistic direction there.
- **Some controls still block.** A non-button control whose handler opens a
  modal dialog (WinForms toolbar items) leaves the app unreadable until the
  dialog closes. Reported as "still busy", and `press_key Enter` still works.
- **No approval gate.** It can now act where you aren't looking. The feed
  shows everything, but nothing asks first — including for destructive steps.
- **Minimised UWP apps are suspended** and won't respond. Not handled.
- **The mouse fallback** (controls with no pattern at all) is the least-tested
  path: it worked on a WinForms combo, and that's the only evidence.
- **The model sometimes repeats itself** in one reply (a preamble and a final
  paragraph saying the same thing). Cosmetic; it's the model's output.
- **Hub, Workflows, Rewind and Settings still show fake data.** Chat is the
  default view, but they're one click away and look real.
- **`README.md` is now out of date** on this branch ("not reliable yet",
  "recorded in the developer test panel"). Left alone on purpose — it's yours.
- **`uia.rs` is 1,136 lines** (was 1,053; over the 500-line rule before I
  arrived). I added to it rather than split it.
- Docs updated: `architecture.md`, `TASK.md`, `claude.md`, plans 03/04
  status. `PLANNING.md` and `TECHSTACK.md` still describe Terminator as the
  hands.

## 9. What I'd do next

1. **Shadow Mode, now that it's possible.** A recorded step can be a ref-less
   description (role + name + position in tree) plus the postcondition the
   engine already computes. Replay is the existing `/act`; "did it land?" is
   the existing verdict. This is the steel-business feature, and the hard
   prerequisite — verifiable, background replay — is what this run built.
2. **A goal check at the end of a task.** One cheap final look: "the user
   asked for X; does the window show X?" Closes the 460 problem.
3. **Approval gates** for destructive or irreversible steps. The verdict
   machinery makes "preview, then do" straightforward: show the target and
   expected effect, wait for a click in the feed.
4. **Prove it on the browser**, then decide whether Playwright is needed at
   all. If Chrome's patterns hold up, one mechanism covers both.
5. **Speed**: UIA cache requests for the walk; diff a subtree, not the window.
6. **Halo overlay** (from `docs/research/heyclicky.md`). Bounds are already
   in every snapshot; drawing "I'm about to click here" is a small step and
   the best demo this product could have.
7. Delete or honestly label the mock views.
