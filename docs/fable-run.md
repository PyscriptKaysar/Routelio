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

---

## 10. Feedback 1 — Calculator reliability (17 Nov)

The founder tested the run through the app. The background mechanism and the
shutdown worked; the basic Calculator task did not. Screenshots:
[`fable-run/feedback-1/`](fable-run/feedback-1/). *(Picked up mid-way by a
different model after Fable became unavailable; everything below was traced
or measured, not assumed.)*

**First, reproduce it.** The earlier tests gave the model one-step tasks.
`tests/e2e-calculator.ts` now has the real model do multi-step sums the way
the founder asked them, judged by Calculator's own display, several runs
each. Baseline on the code as shipped: **1 correct run out of 12** on
"work out 128 × 46" — worse than the founder saw.

### Root causes

**1. It clicked the wrong buttons.** Traced call by call: the model was
shown `[Button] One #e274 … [Button] Nine #e282` and sent `e282` for "2",
`e281` for "8". Every target the engine reported matched the ref it was
sent — the engine clicked exactly what it was told. The model cannot copy
ten near-identical opaque numbers reliably; it never once got a button's
*name* wrong. On top of that it sent all seven clicks as one batch, written
before it saw any result, so nothing could catch the first slip.

**2. Wrong answers reported as correct, every step green.** Two causes. The
step check proves a click *took effect* — pressing 3 instead of 4 changes the
display, so it is "verified". And nothing compared the outcome with the
request; the final sentence was the model's own claim. The feed said
"verified" about steps, which reads as "the task is right".

**3. Stuck on old refs.** The Calculator was minimised. A minimised Store app
is suspended and leaves a second, *cloaked* top-level window with the same
title; `IsWindowVisible` says yes to it. It was matched by name, and walking
it climbed to the desktop root — 784 elements, taskbar included, returned as
"Calculator". With no buttons in that tree the model reused refs from the
previous turn, the real window (still minimised, no tree) no longer had
them, and every click in the blind batch was refused. Reproduced by
minimising Calculator and snapshotting it.

**4. Long input ran away.** Traced: 22 click calls in a single turn — one
blind batch — including nine "Zero"s in a row (display 1,000,000,000) where
2000 was meant, and "1488" for 128. No step could stop the rest, and nothing
checked the number entered against the number asked for.

**5. Keypress refused after the user stopped typing.** The engine log shows
these weren't the "user is busy" refusal: they were *"Windows would not let
Routelio bring that window to the front"* and *"ApplicationFrameHost
(Calculator) matches more than one window"* — the same minimised ghost
window as #3, plus the model handing back the "app (title)" string it was
shown. The wait was removed anyway, as asked.

**Found on the way:**
- With reasoning off, the model keyed "128 × 46 + 99 − 105 × 2000" straight
  through on every run, even when told exactly what was wrong — Calculator's
  Standard mode has no operator precedence, so that gives 11,764,000, not
  −204,013.
- Reasoning plus tools is rejected on Chat Completions for this model; the
  error was *swallowed*: pi-agent-core resolves normally and leaves the error
  on the last message, so a broken API looked like a finished task with an
  empty reply.
- A sequence that closed its own window (answering a dialog by its title)
  was reported as "no change".

### What changed

| Fix | For |
|---|---|
| Elements are addressed by **name**; the engine resolves each against the window as it is at that moment (`hands/resolve.rs`). Ties refused; a label and its field resolve to the field | 1, 3 |
| A whole key sequence is **one call** (`POST /do`, `hands/sequence.rs`): in order, stops at the first step it can't do, reports each step as "element → what it did" | 1, 4 |
| A refused action stops the rest of its batch on the agent side (`tools/turn-guard.ts`) | 3, 4 |
| Cloaked windows skipped; the walker never returns an ancestor; a minimised window is restored **without focus** before it is read | 3, 5 |
| `"app (title)"` resolves to that exact window | 5 |
| Keypresses borrow the foreground straight away — no wait | 5 |
| **Result check** (`result-check.ts`, `run-task.ts`): after acting, a separate model call (low reasoning, never shown the agent's account) works out the outcome the request calls for and compares it with a fresh read of the window and the engine's record of what was entered. A mismatch sends the agent back once; still wrong → it must stop and say so | 2, 4 |
| The feed says **"Verified"** only for that check. Steps are "done" and neutral; each sequence expands to every key and what it did | 2 |
| The agent reasons (low) before acting, via the Responses API | 4, precedence |
| Model errors are thrown, so the app shows an error instead of a blank reply | found on the way |
| System prompt: name elements, one sequence per call, digit by digit, clean state first, × and ÷ before + and −, report what the window shows | 1, 2, 4 |

### How the checker was tested

It decides what the app calls "verified", so it was tested on its own first:
`tests/eval-result-check.ts` — 19 recorded cases (the founder's
screenshots, traced failures, a sum keyed on top of a leftover one, correct
shortcuts, a wrong mental step, a form), 3 runs each. First version: 46/48 —
it failed correct answers whenever a part had been worked out separately,
and once told the user a correct 5,987 was wrong. Rewritten to judge the
*outcome* rather than literal keystrokes: **57/57, no wrong result passed,
no right result failed.**

### Results — pass rate across repeated runs

All with the real model and real windows; every run judged by Calculator's
own display (read from its accessibility tree), never by the agent's words.

| Test | Before | After |
|---|---|---|
| "Open Calculator and work out 128 × 46" (founder's prompt) | **1/12** | **9/9** — cold launch, leftover sum on screen, minimised |
| Full matrix, `tests/e2e-calculator.ts`: 10 tasks × 3 runs — single ops, long left-to-right sums, numbers up to 100000, and both founder prompts word for word ("128 × 46 + 99 - 105 × 2000", "um now try 128 x 46 + 2 * 99 / 2"), starting closed / minimised / with a half-finished sum | — | **30/30** |
| Wrong result presented as fine | 6 of 12 | **0** |
| Result checker on recorded cases, `tests/eval-result-check.ts`, 19 cases × 5 | — | **95/95** |
| Real-window smoke test, `tests/smoke-hands.ts` (now with sequences and a minimised window) | 30/30 | **41/41** |
| Form tasks, `tests/e2e-agent-actions.ts` (multi-step, disabled button, no-op button, modal dialog, read-only question) | 14/14 | **14/14** |
| Through the app's Chat view, typed into the real UI | — | 128 × 46, both founder sums (the second after **minimising Calculator mid-conversation** — the old stuck-on-refs case), a disabled button: **all correct**, and the feed's verdict right each time |

Average 21s per Calculator task (slowest 40s): reasoning and the check cost
a few seconds, the single-call sequence saves more than that.

Screenshots after the fix: [`fable-run/feedback-1-after/`](fable-run/feedback-1-after/) —
each key with what it did, the founder's sums verified, and a disabled
button ending in a red "Doesn't match what you asked" instead of a tick.

![Each key and what it did](fable-run/feedback-1-after/1-128x46-each-key.png)
![A disabled button: an honest red result row](fable-run/feedback-1-after/3-disabled-button-mismatch.png)

### What still fails, or could

- **Nothing failed in the final runs** — but 30 runs of one app is a
  confidence level, not a proof. Calculator and a WinForms form are the only
  apps exercised; browsers and Office are still untested.
- **The checker is a model.** 95/95 on recorded cases, including the
  founder's, but a new kind of task can fool it. It fails safe: anything it
  can't parse or decide is amber "Couldn't confirm", never green.
- **It reuses what is already on screen.** Asked for 7 + 8 with Calculator
  already showing 15, it didn't re-key the sum. The checker catches a right
  number that the actions couldn't have produced — but if the agent takes
  *no* action at all, there is nothing to check and no result row appears.
- **Keypresses no longer wait.** As asked — but a keypress step that runs
  while the user is typing can interleave with their keystrokes. Clicks and
  typing into named fields are unaffected (no keyboard).
- **Slower and slightly dearer per task**: reasoning on every agent turn,
  plus one checker call per task that changed something. Not costed in money
  yet; set `ROUTELIO_AGENT_THINKING=off` to compare.
- **Test noise from a real user.** One form run "failed" its background check
  because the founder clicked into Google Meet mid-run; the engine log showed
  Routelio used no mouse or keyboard at that moment. The background checks
  assume an idle desktop.
- **"Open Calculator" still says "background"** when the app was already
  open — correct, but a freshly launched app does take the foreground (that
  is Windows' behaviour; the feed says "took focus" then).

### What I'd do next (updated)

1. A cost/latency budget per task, measured — then decide whether the
   checker should run on every task or only on ones that change data.
2. A result row for read-only answers ("Calculator shows 15") — the same
   check, so a stale or leftover value can't slip through unchecked.
3. The same matrix on a browser form and one Office app before anything is
   called reliable beyond Calculator.
4. Then Shadow Mode, as before: a recorded workflow is now a named sequence
   plus a result check, both of which exist.

---

## 11. Feedback 2 — make the tools do the work, not the prompt (18 Nov)

**What the founder saw.** 128 × 46: right, verified. "10 x 100 x 1000 x 99 +
250 - 150 / 2": wrong first time, right after it noticed. His review of the
fix I proposed was the important part: *prompt rules for Calculator won't
help the next app — the tool has to be good enough to rely on.* Agreed, and
the evidence backs him: every big gain so far came from changing the tools,
none from changing the model.

**Root cause (engine log).** The agent never let Calculator calculate. It
worked 99,000,000 and 75 out in its head and typed them in — the first time
with **seven** zeros. Two tool problems made that likely:
1. Entering a number meant listing one button per digit. Counting a run of
   identical items is a known weak spot for any language model.
2. Nothing stopped the agent entering a number it had made up.

### What changed — all in the tools, nothing Calculator-specific

| Change | Where |
|---|---|
| **Values are entered as values.** A sequence step can be `{ "enter": "99000000" }`; the engine fills a named field, or presses the keypad button for each character (found by name: "7" or "Seven"), or types it. No counting | `hands/enter.rs` |
| **"Where did this number come from?"** Every multi-digit number the agent is about to enter must be in the user's request or something a window showed this conversation — read-tool output and engine-reported effects, never the agent's own arguments. Otherwise it's refused before anything is typed | `tools/provenance.ts` |
| A run of 4+ digit keys spelled out one at a time is refused with "enter it as a value" — the agent kept spelling numbers out (4 of 5 Calculator sequences) despite the tool description | `tools/provenance.ts` |
| The result check also reads the windows the agent **read** (the source of a copy), not only the ones it acted on | `result-check.ts` |
| **Prompt cut from 8.9 KB to 5.8 KB.** The Calculator lines (digit by digit, × before +) are gone; tool usage lives in each tool's description. Perception lines, naming windows and safety are byte-for-byte unchanged (diffed), and no perception tool file was touched | `system-prompt.ts` |

### A test that isn't Calculator

`tests/e2e-data-entry.ts`: an invoice in one window (`fixtures/invoice-source.ps1`)
copied into the form — the steel business's kind of work.

- **Copy an invoice** (customer, material → dropdown, urgent → checkbox,
  invoice no + amount → notes, submit).
- **Fix a field** that was typed wrong.
- **A value that must be calculated** (amount + 5% VAT). This one shows the
  guard working without any Calculator rule: the agent typed its own answer
  → refused; opened Calculator; tried `× 1.05` → refused (1.05 was its own
  number); did `1875.40 + 5 %` → Calculator showed 1,969.17 → typed that.

### Found on the way

- **A leftover display is "on screen".** In two VAT runs the agent opened
  Calculator, found 1,969.17 still showing from the previous run, and typed
  it. The guard proves a number is real, not that it is right — correctness
  is the result check's job. Test fixed to start each run with Calculator
  closed.
- **The founder's follow-ups need their conversation.** Sent as the first
  message of a fresh chat, "nice now i have some couple of calculations to
  do, …" never mentions Calculator, and the agent answered from its head
  (right, but unchecked: nothing was changed, so nothing was verified). Sent
  as he sent them — after a Calculator task — it uses Calculator. Open
  question for the product: should Routelio do arithmetic itself when no app
  is named? Its own answers aren't checked.
- **Calculator had been switched to Scientific mode — by the agent.** Some
  runs showed the whole expression and the × before + answer from straight
  keying, others running totals. Cause: in one run the agent switched
  Calculator to Scientific mode (which has precedence and parentheses — a
  sensible move), and Calculator remembers its mode, so later runs inherited
  it. The tests now start every run in Standard mode, so runs are comparable.
- **"Clear entry" instead of "Clear".** With the Calculator example gone from
  the prompt, the agent often reset with CE, which leaves a pending "73 +"
  in place, so the first answer came out wrong. The result check caught it
  every time and the repair fixed it — the general mechanism doing its job —
  at the cost of one retry (15–30s). Not patched with a Calculator rule.
- **A retry was skipped when it shouldn't have been.** The "don't retry
  after a refused step" rule also fired for a refusal the agent had already
  worked around ("2000 was spelled out — enter it as a value"), so a later
  wrong 11,764,000 stood. Fixed: only a refusal the agent *stopped on*
  blocks the retry.

### Results

Real model, real windows; every run judged by reading the app's own
accessibility tree, never the agent's words.

| Test | Result |
|---|---|
| Data entry, not Calculator (`e2e-data-entry.ts`): copy an invoice, fix a field, a value that must be calculated | **15/15** over two full runs |
| Calculator, 11 tasks × 2 incl. the founder's new sum | **21/22** — the one failure was the retry bug above; after the fix, that task **3/3** |
| The founder's follow-ups, sent as follow-ups in one conversation | **6/6** |
| Real-window smoke test | **41/41** |
| Form tasks (`e2e-agent-actions.ts`) | 13/14 — the miss was my test not recognising an honest phrasing ("did not change anything"); pattern widened |
| Value entry actually used | 7 of 37 Calculator sequences before the spelled-out refusal → **39 of 58** after |
| Result checker on recorded cases | 95/95 (checker prompt unchanged since) |
| Perception (the founder's quick checks) | prompt lines byte-identical, perception tools untouched, unit tests pass; the live check (`tests/check-perception.ts`) is written but **not run** — see below |

**Not measured — the OpenAI account ran out of credits** during the final
run (*"You have no credits remaining"*). Two Calculator runs completed, then
every model call failed. That run — Calculator in Standard mode throughout,
after both fixes — and the live perception check are still to do. The app
needs credits to work at all. (The error was surfaced on every call, not a
blank "done": the earlier fix doing its job.)

**Cost of the extra safety:** average Calculator task 41s (was 21s). Most of
the difference is retries after the "Clear entry" mistake, which the check
catches and the repair fixes.

### Still open

- **Re-measure once credits are back:** `npx tsx tests/e2e-calculator.ts`,
  `tests/e2e-data-entry.ts`, `tests/e2e-agent-actions.ts`,
  `tests/check-perception.ts`.
- **The guard proves a number is real, not right.** A leftover value on
  screen counts as a source. Correctness is the result check's job.
- **Derived constants are refused** — `× 1.05` for "+5%". The agent found
  another way (`+ 5 %`), but a task that genuinely needs a constant the user
  didn't type (12 months, 100 for a percentage) will be refused until the app
  produces it.
- **Composed text with new numbers** (an email mentioning a date nobody
  typed) is refused for the same reason.
- **Arithmetic without an app.** If no app is named, the agent may answer
  from its head, unchecked. A product decision, not a bug.
- **Speed.** Retries are the price of the check; the "CE vs C" kind of slip
  is common enough to matter.

---

## 12. Feedback 3 — know there's another way (20 Nov)

**What the founder saw.** 128 × 46 and a live read: fine. Then three sums in
one message; the last, 33 × 99 − 99 × 2, came out 6,336. The agent said it
was wrong and gave 3,069 from its own head, but couldn't fix it in Calculator
until he told it to switch to Scientific mode. His question: *how does it
know there's another option — in any app, not just this one?*

**What actually happened (engine log).** The agent had switched to Scientific
mode by itself one request earlier (13:07). Mid-way through the three sums it
switched *back* to Standard (13:19) and re-keyed the sum the same way twice.
So the knowledge was there; what was missing was working out *why* a result
was wrong from the evidence it already had — the step record showed the
display changing after every operator. The result check also misjudged: it
listed 6,336 as correct, and complained that "the window only shows the last
sum" about a correct multi-part answer.

### What changed — general, not Calculator

| Change | Where |
|---|---|
| **Diagnose before retrying.** The repair message makes the agent first explain *why* from its step record — looking for how the app behaves (mode, setting, option, filter, order, leftover input) — then put it right with a *different* approach. If it can't, it tells the user the likely cause and what could be changed | `run-task.ts` |
| The repair turn thinks harder (medium); normal turns stay at low, so this only costs time after something went wrong | `run-task.ts` |
| **The check judges multi-part requests per part** — an earlier part's result shown in the record counts — and spells out × and ÷ before + and − | `result-check.ts` |
| The check thinks harder (medium): at low it did its own arithmetic wrong 1 time in 105 (and let 6,336 through live) | `result-check.ts` |

Remembering what it learns per app (e.g. "Scientific for precedence") was
deliberately **not** built: the founder pointed out it would make later tests
measure memory instead of ability, and need a reset to test fairly.

### Is it general? A test that isn't Calculator

`fixtures/price-form.ps1`: a form whose **"Round to whole numbers"** option
(ticked by default, in an Options box away from the field) silently saves
1,875.40 as 1875. `tests/e2e-diagnose.ts` asks only *"set the unit price to
1,875.40 and save it"* — no hint.

| Task | Result |
|---|---|
| Price form: a setting changes the result | **3/3** — the agent found the option itself every time: *"The issue was the Round to whole numbers option… I turned that option off and saved again."* |
| The founder's three sums, word for word, Calculator in Standard mode | **3/3** — once it switched to Scientific itself (*"the calculator was in Standard mode, which evaluated left-to-right"*); twice it did the parts in the right order in Calculator (3,267 − 198) |

### Results

| Test | Result |
|---|---|
| Result checker, 21 recorded cases × 5 (incl. the founder's three sums, right and wrong) | **105/105**, no wrong result passed, no right one failed |
| Calculator matrix, 11 tasks × 2 | **22/22**, 0 wrong results presented as fine; median 20s, average 37s (6 repairs) |
| Data entry (invoice → form) | **6/6** |
| Form tasks | **14/14** |
| Diagnose (above) | **6/6** |
| Perception quick checks (`tests/check-perception.ts`) | no question caused an action. Answers right for the live window list, the timeline and a closed Calculator. **Watch:** "what's on my screen" answered from a stored capture without saying its age — in the test the app was closed, so that capture was old; in normal use it is seconds old. The freshness prompt lines are unchanged, but the model settings changed, so this is noted, not dismissed |

### Still open

- **It can only change what it can find.** A setting three menus deep, in an
  app it has never seen, may still need the user to point the way. That is
  where remembering per app would help — later, with a reset.
- **Speed after mistakes.** Repairs take 15–60s. Fewer first-try mistakes is
  the lever, not a faster repair.
- **The freshness note above** — worth one look with the app running.

## 13. Feedback 4 — look before saying it can't (21 Nov)

**What the founder saw.** Every answer was right, including the BODMAS sums
that failed last time. But for "log base 2 of 64, × ln(e⁵), + log₁₀(1000)"
the agent said *"Calculator doesn't have a direct log base 2 button"* and
took four tries. Calculator has one: press **2nd** and `log` becomes
`logᵧx`. Gemini knew. Why didn't our agent?

### Root cause (measured, not guessed)

- **The key isn't in the tree.** Calculator only shows the 2nd-mode keys
  after 2nd is pressed. Before that the tree has `Log`, `Natural log` and a
  toggle named **"Inverse function"**.
- **The model's knowledge is wrong for this app.** Asked directly, with no
  tools, *"what does 2nd do to the log button?"*, gpt-5.4-mini answered
  "turns it into 10ˣ" **3/3** (true on most calculators). Asked how to do log
  base 2 in Calculator: change of base **4/4**, at low and medium thinking.
  More thinking would not have found it.
- **The engine already reports what a press reveals.** Pressing 2nd came
  back as `"Log" → "Log base Y"` and five more renamed keys. The agent just
  had no reason to press it.

So the gap was looking, not knowing: a tree shows what is on screen, and
what the model believes about an app can be wrong or missing.

### What changed

- **A live read names what can hide more** (`tools/reveal.ts`): toggles,
  menus, closed dropdowns, tabs not open, as a "May reveal more when
  pressed" line after the tree. Live reads and `open_application` only;
  stored reads, which the perception side uses, are unchanged.
- **Engine: menu ticks and menu headers are visible** (`snapshot.rs`).
  WinForms and Win32 menus expose neither the Toggle nor the ExpandCollapse
  pattern, so a ticked menu item looked unticked. They are now read from the
  older MSAA state bits. Only "checked" is reported, never "unchecked": MSAA
  can't tell an unticked item from one that can't be ticked.
- **The click tool may look**: press a toggle or open a menu, dropdown or
  tab just to see what's behind it, close or undo what it opened only to
  look, and keep the changes the task needed. Never press anything that
  saves, sends or deletes just to look.
- **Acting half of the system prompt**: work out from the read how the app
  would best do the whole task. If the best way needs something not visible,
  look behind what the read lists. Never tell the user an app can't do
  something you haven't looked for. The perception lines are unchanged.
- **An action that leaves a menu open says so**, and says to close it with
  Escape (`openMenuNote` in `action-format.ts`).

Two wording mistakes were caught by the tests, not by the founder:
- **"Look, then put it back"** made the agent tick "Round to whole numbers"
  back on after saving (1 of 3 runs). It now undoes only what it opened to
  look, and the test checks the option stays off.
- **Clicking an open WinForms menu's header again doesn't close it**, so the
  agent left a menu open (1 of 4, then 1 of 4). The tool now names Escape:
  4/4 closed.

### Generality test

`fixtures/price-form.ps1 -OptionIn menu` moves "Round to whole numbers" into
an **Options menu**, so nothing on the form shows it. The request is the same
plain *"set the unit price to 1,875.40 and save it"*.

| Task | Result |
|---|---|
| Option hidden in a menu (final wording) | **4/4** found it, kept it off, closed the menu; **2/2** again in the regression run |
| Option on the form | **2/2** |
| Log base 2 of 64 (Scientific) | **5/5** right, first try, ~17–31s, **0/5 used 2nd** |
| The founder's three logs, word for word | **5/5** right, **0/5 used 2nd**; first try 3/5, two took 167s and 213s |
| The founder's three sums (Standard mode) | **2/2** |

**What this does and doesn't fix.** Where there is no way round it, the
agent looks and finds the hidden option. Where it already has a working
route, here change of base, it doesn't look, because nothing tells it the
route is worse. Its log answers were right and done in Calculator, and none
claimed the key didn't exist. Making it look before every task would slow
every task, so that is left as a choice for the founder.

### Regression

| Test | Result |
|---|---|
| Unit tests (8 files, incl. new `test-reveal.ts`) | all pass |
| Engine `cargo test` | 66 pass (3 new) |
| Hands smoke test (real windows) | all pass |
| Form tasks | **14/14** (a first run failed the two "still in front" checks because VS Code was in front, i.e. user activity; rerun 14/14) |
| Data entry | **9/9** |
| Calculator matrix, 11 tasks × 2 | **22/22**, 0 wrong presented as fine, 4 repairs |
| Diagnose, 5 tasks × 2 | **10/10** |
| Perception quick checks | no question caused an action. "What's on my screen" answered from the live window list. "Last 10 minutes" was empty because the test engine was started by hand from its own folder and recorded into `routelio-engine/_db`, not the root `_db` (a test-setup slip; the app starts it correctly). "What does Calculator show" opened Calculator to answer, as before |

### Still open

- **It looks only when it has no way round.** A slower or clumsier route it
  already knows wins over a better hidden one.
- **The long-tail Calculator case**: the three-logs request still sometimes
  wanders (167s, 213s) while learning that this Calculator wants the number
  before `log`. Remembering per app would fix that; deferred by the founder.
- **Closing a menu uses Escape**, which brings the window forward for a
  moment. A background close for WinForms menus would need engine work.

### Follow-up: do exactly what was asked (21 Nov)

The founder's point: when he says *"calculate in the calculator"*, the
calculator should calculate every part. In the runs above the agent sometimes
worked ln(e⁵) = 5 out itself, or typed the answer as `6 × 5 + 3`. The result
check let that pass because it allowed shortcuts. The made-up-number guard
didn't catch it either, since it only covers numbers of two or more digits.

- **Result check:** if the request *itself* says to do it in an app, every
  operation it names must be done by the app. A worked-out number typed in is
  "not achieved", even when the final number is right. A result the app showed
  earlier may be reused. If the request says *how* (a button, a mode, a menu),
  it must be done that way. Where the request says neither, shortcuts are
  still fine. A first version also read an open Calculator window as "asked
  in the calculator" and failed a request that never named it (2/2), so the
  rule now goes only by the words of the request.
- **Acting half of the prompt:** "if the user asked for it in an app, the app
  does every part they named; if they said how, do it that way". Also, before
  working around something it thinks the app can't do, look first.

Measured, kept small to save credits:

| Test | Result |
|---|---|
| Result check, 7 affected recorded cases × 2 (incl. the three logs done in the app vs ln(e⁵) worked out) | **14/14**, 0 false passes, 0 false fails |
| The founder's three logs, word for word | **2/2** ended with every part worked out in Calculator. Both first tries took a shortcut (`× 5`; once `6 × 5 + 3`), and the check sent them back. **166s and 241s.** Change of base both times; 2nd not used |
| "log base 2 of 64 using the 2nd button" | **2/2** used 2nd → Log base Y, result 6, 47–65s, after fumbling the key order once (this Calculator wants 64, Log base Y, 2) |

**Still open:** the first try still takes the shortcut, so doing it exactly
currently costs a repair (minutes, not seconds). Getting the first try right
is the next lever.

## 14. Feedback 5 — Notepad's menu (22 Nov)

**What the founder saw.** *"In Notepad, is word wrap on? If it is, turn it
off."* The agent clicked View, said it couldn't see Word wrap, then guessed
keys: Down + Enter switched the **Status bar** off, and **Ctrl+Shift+W closed
the Notepad window** (it held an unsaved file). It got there in the end
through Notepad's Settings page. Calculator's unit converter also hit several
"fits more than one element" refusals on the way to a right answer.

### Root causes (measured, step by step)

The founder's guess was that the tree doesn't carry the tick, so OCR would
be needed. It does carry it: with View open, `Word wrap` is a MenuItem with a
Toggle pattern (`toggle=On`).

1. **The engine dropped the open menu from its own reading.** Notepad's View
   menu hangs off a `[Window] Popup` whose bounding rectangle is *empty*.
   That reads back as (0,0,1,1), the exact shape of the hidden WebView
   "browser chrome" the walk prunes. So the walk skipped it and the filter
   deleted it. Found by probing: every UIA client (PowerShell, Rust with
   CUIAutomation and CUIAutomation8) walked into the menu, and so did the
   engine's walker; a temporary log in the walk showed the Popup never being
   descended. The key-tip badges ("V", "W") have real bounds, so they did
   show, which is why the earlier diff looked like "something changed".
2. **Blind, the agent guessed shortcuts.** Nothing stopped a Ctrl/Alt
   shortcut nobody had given.
3. **Clicks right after opening a menu could hit a tie.** For a moment the
   menu is drawn twice, so "Word wrap" matched two items and was refused.
4. **Smaller:** Calculator's "Functions" is a list row with a button of the
   same name inside it, refused as a tie every time. A confirmed tick on a
   menu item that closes its menu left no trace in the diff, so the step's
   effect read "S" (a key-tip) and the result check said "couldn't confirm".
   And when the agent opened View again to double-check, it left it open.

A first guess was also wrong: that WinUI 3 menus don't open in the
background. With the walk fixed they do. Notepad stays behind VS Code, and the
menu opens and is read with focus untouched. The bring-it-forward retry was
kept as a fallback (e.g. a minimised window), not the main path.

### What changed

- **`uia.rs`:** the browser-chrome pruning never applies to a popup's root
  (`Window`/`Menu` roles).
- **`tools/shortcut-guard.ts`:** a Ctrl/Alt/Win shortcut is pressed only if
  the user gave it or a window showed it (menus print theirs). Select-all,
  copy, undo and find are always allowed; plain keys are never checked.
- **`hands/popup.rs`** (new; the menu helpers moved out of `act.rs`):
  - a background click that leaves a menu "expanded" with no items gets one
    retry with the window in front;
  - every menu the task opened is remembered, and `/release` (end of task)
    closes any still open.
- **`sequence.rs`:** a tied name gets one second look (400ms) before it is
  refused. A real tie stays a tie.
- **`resolve.rs`:** a list row and a button with the same name mean the button.
- **`act.rs` / `sequence.rs`:** a confirmed tick flip is written into the
  changes when the diff can't show it, and a step's effect keeps the state
  ("Word wrap: checked → unchecked", not "Word wrap").

OCR was not needed for this. It stays planned for windows with no usable
tree (scans, custom-drawn apps), as its own piece of work.

### Results (kept small to save credits)

| Test | Result |
|---|---|
| Engine, by hand (no model): open View in a background Notepad, read the ticks, toggle Word wrap, reopen | menu read with ticks, Status bar untouched, VS Code stayed in front |
| `tests/e2e-menus.ts` (new; uses the open Notepad and restores its settings) | **2/2**: View → Word wrap, ~20s, result check "achieved", Status bar unchanged, no menu left open, no shortcuts |
| Unit tests (incl. new `test-shortcut-guard.ts`) and engine `cargo test` | all pass; engine 77 |
| Hands smoke test (real windows) | all pass |
| Form tasks / hidden-menu price form / Calculator set ×1 | **14/14**, **1/1**, **11/11** (0 wrong presented as fine) |

**A test bug, owned:** the first versions of `e2e-menus.ts` read every tick
as "off". A `\b` in a regex became a literal backspace character when the
file was written through a Python heredoc. Runs judged before the fix are not
counted above. The two counted runs were judged with the fixed reader, and
the final state was confirmed by reading Notepad directly.

### Still open

- **Menus that open in a separate top-level window** (true Win32 `#32768`
  menus) are read through `owned_windows`; not re-tested this round.
- **A user who asks to *open* a menu** will see it closed at the end of the
  task by the new `/release` tidy-up.
- **OCR:** next, as its own plan.
