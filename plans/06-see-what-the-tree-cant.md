# 06 — Type through the app, read the formatting

**Status:** ✅ done 1 Dec 2026 (checkpoint 2 passed) · **Depends on:** — · **Unlocks:** Notepad/Word-style tasks done right, and never "Verified" when they aren't

## Why this first

The action layer can't yet do basic tasks reliably. The latest failure:
"in a new tab type quotation : 3000 (make this bold and italic)" came out
plain in Notepad and was marked **Verified**. Two causes, both general:

1. **Typing goes around the app.** `set_text` (`hands/strategy.rs`) uses UIA
   `SetValue` whenever a control offers it, and Notepad's text area does. That
   writes the text directly, so Notepad's Bold/Italic never apply. Worse: in
   append mode it writes old text + new text as one value, which can wipe the
   formatting already there.
2. **Nobody reads the formatting.** The tree gives a document's words but not
   how they look, so the agent and the check can't tell plain from bold.

Cost is not a goal of this plan. The cost log keeps running.

## What step 1 changed

The first version of this plan had the agent and the checker look at a
screenshot after every action (UFO's way). Step 1 tested that idea first, and
it failed:

- **Vision can't be trusted to judge formatting.** Asked whether
  Notepad text was bold, gpt-5.4-mini called *plain* text bold about 1 time in
  4, even with a plain question at full detail. gpt-5.4 was worse. A check
  that's wrong 1 in 4 times, in the "Verified" direction, is the bug itself.
- **Windows reports formatting exactly.** UIA TextPattern on Notepad's text
  area (`Document`, class `RichEditD2DPT`) returns `FontWeight=700,
  IsItalic=True` for that text. It's exact, instant and free. We just never
  asked for it.

So the plan is now two fixes, not screenshots. `/screenshot` stays in the
engine, unused, for later: apps with no usable tree (old business software).

## The design

**1. Documents report their formatting.** When the hands read a window, every
`Document` node (Notepad, Word, mail bodies) gets a `format` note listing its
non-plain runs, or saying it's plain:

```
[Document] Text editor #e14 (text: quotation : 3000, format: bold italic "quotation : 3000")
[Document] Text editor #e14 (text: quotation : 3000, format: plain)
```

- Read with TextPattern, walking the text by format runs (`TextUnit::Format`).
  Attributes: bold (weight ≥ 600), italic, underline, strikethrough.
- Only on live reads by the hands (snapshot, the after-action read), not the
  2-second background capture.
- Capped: at most 20 runs, each run's text clipped. A long document says how
  many runs were left out.
- `format: plain` is said out loud, so a missing note means "this app doesn't
  report formatting", never "plain".

The note flows through what already exists: the agent's tree view, the
per-step "what changed" diff, and the result check (which reads the same tree
view). A formatting change now shows as a changed line.

**2. Typing into a document uses real keystrokes.** A rule by control type,
not by app:

- `Edit` fields keep `SetValue`: fast, works in the background, read back to
  confirm.
- `Document` controls skip `SetValue` and type for real, borrowing the
  foreground as keys already do. Append = jump to the end, then type.
- The jump to the end is skipped when the caret is already there, so a Bold
  the agent just switched on isn't reset by moving the caret.

**3. The checker gets one evidence rule.** Added to its prompt: *only what the
evidence shows counts. A part of the request the evidence can't show is
"unclear", never "achieved".* This covers apps that don't report formatting.

No agent prompt change is planned. If the smoke test shows the agent ignoring
`format:`, we add one general line then.

## Tech + code layout

| Where | What |
|---|---|
| `routelio-engine/src/hands/format.rs` (new) | Walk a document's format runs; turn runs into the `format` note (pure, unit-tested) |
| `routelio-engine/src/hands/snapshot.rs` | Add `format` to `Document` nodes on live reads |
| `routelio-engine/src/uia.rs` | `format` field on node attributes (omitted when empty) |
| `routelio-engine/src/hands/diff.rs` | `format` in `Line` and `describe`, so changes show |
| `routelio-engine/src/hands/strategy.rs` | `set_text`: documents type for real; skip the jump when the caret is at the end |
| `pi-agent-service/src/tools/screen-utils.ts` | Show `format:` in the tree line |
| `pi-agent-service/src/result-check.ts` | The evidence rule |

## Steps and checkpoints

1. ~~**Screenshot route + vision probe.**~~ Done 30 Nov. See "What step 1
   changed".
2. ~~**Documents report formatting** (design 1).~~ Done 30 Nov. See "Step 2
   result".
3. ~~**Real keystrokes for documents** (design 2).~~ Done 30 Nov. See "Step 3
   result".
   🟡 **Checkpoint 1:** the founder runs the Notepad bold/italic request in the
   app.
4. ~~**Checker evidence rule** (design 3), plus the text display fix from
   checkpoint 1.~~ Done 1 Dec. See "Step 4 result".
   🟡 **Checkpoint 2:** the founder runs the basic-task list, each task 3 times.

## Done when

- [x] Every task on the basic-task list comes out right, or the feed says plainly that it didn't. Never "Verified" on a wrong result. The list: a Calculator sum, a mixed sum (`128 × 46 + 99 − 105 × 2000`), Notepad typing with bold and italic, filling the test form, saving a Notepad file under a name
- [x] The Notepad bold/italic request comes out bold and italic (checkpoint 1)
- [x] Appending to a formatted document keeps its formatting (checkpoint 1)
- [x] Result-check eval: the old cases still pass, and so do the new formatting cases (see "Step 4 result" for the one known flaky pair)
- [x] `docs/architecture.md` updated (format note, document typing, `/screenshot`, text escaping, the evidence rule)

## Not in this plan

- Screenshots for the agent or the checker. Kept for apps with no tree.
- Headings, lists, font sizes and colours in the format note. Add when a
  task needs them.
- Selecting a piece of text to format it afterwards. If the agent needs this,
  it has keys (Shift+Home etc.) today.
- Cutting cost, switching to DeepSeek / Qwen, OCR, Office COM APIs, browsers.

## Step 1 result (30 Nov 2026)

Built `POST /screenshot` (`hands/screenshot.rs`). It captures a window
behind others in about 0.5 s; a screenshot is about 850 tokens (~$0.001).
Probe: `tests/probe-vision.ts`, run on a plain and a bold-italic Notepad
document.

| Variant | Plain (should be "not bold") | Bold italic |
|---|---|---|
| gpt-5.4-mini, low thinking | 3/5 | 10/10 |
| mini, medium thinking | 6/8 | 4/4 |
| mini, cropped and zoomed 2× | 8/8 | 1/4 (missed bold) |
| gpt-5.4 | 1/6 | 3/3 |
| mini, plain chatbot question, detail low / auto / high | 9/12 | 12/12 |

The first prompt ("look closely at the strokes") made it worse. The plain
question did better but still called plain text bold 1 time in 4. The
`detail` setting changed nothing; every call used the same ~900 tokens.

## Step 2 result (30 Nov 2026)

`hands/format.rs` (new), wired into `snapshot.rs`, `uia.rs` (`format`
field), `diff.rs` (shown, and a change counts as a change) and the agent's
`screen-utils.ts`. 9 new unit tests in the engine, plus 1 in the agent;
the engine's 90 pass.

Live, on Notepad, through `/snapshot`:

| Document | `format` note | Snapshot |
|---|---|---|
| plain | `plain` | 115–140 ms |
| bold italic | `bold italic "quotation : 3000"` | 330 ms |
| mixed | `bold "3000"; strikethrough "2500"; italic "final"; rest plain` | 170 ms |

One change from the design: a document gets a note only when it **says** it's
editable (`IsReadOnly = false`), not merely when it doesn't say it's
read-only. The looser rule put a long note on VS Code's chat panel, a
webview. Now VS Code and Chrome get no notes, and Notepad still does.

## Step 3 result (30 Nov 2026)

`strategy.rs`: `set_text` skips `SetValue` for `Document` controls and types
for real; it doesn't press Ctrl+End when the caret is already at the end; it
doesn't re-focus a control that already has focus.

Typing turned up a bug that was already there (`input.rs` `send_text`):
characters sent in bursts came out garbled when Notepad was busy (" added
text" → " dddd tttt"). Notepad documents never reached this path before,
because `SetValue` handled them. Fix: one character per `SendInput` with a
20 ms gap. 6 ms still garbled 1 run in 3; 20 ms was clean 5 out of 5. Cost:
a 500-character text now takes ~10 s to type. The exact cause isn't proven;
it looks like the app reading a Unicode key press after the next one has
overwritten it.

Live smoke test, Notepad:

| Test | Result |
|---|---|
| New tab, Bold + Italic on, type | `ok`, `bold italic "quotation : 3000"` |
| Append to the mixed document, cursor at the top | `ok`; bold / strikethrough / italic runs all kept |
| Append to the bold-italic document, cursor at the top | `ok`; still bold italic |
| Append to the plain document, 5 times | 5/5 `ok`, text exact |

Appended text takes the formatting of the text before it (typing after an
italic word is italic). Every editor does this, so it isn't a bug.

Not tried live: replace mode (Ctrl+A, then type). Also, typing now goes
through the app's own autocorrect: Notepad turned "unicode" into "Unicode".
The engine's read-back then says "doesn't hold the text", and the changes
list shows what the app did.

## Checkpoint 1 result (30 Nov 2026)

The founder ran it in the app. Bold italic came out right; `quotation : 3000`
with only `3000` bold italic came out right; adding `total : 5000` kept the
bold italic above it; Calculator gave −204,013 (correct). Faster than before.

Two misreads, both caused by how text is *shown* to the model, not by acting:

1. **Quote marks inside text look like our delimiters.** The tabs really held
   `"3000"` (checked char by char: `0022 … 0022`), but the tree showed
   `text: "3000"` and `format: bold italic ""3000""`. The agent and the
   checker both concluded the quotes were missing. That cost 14 actions,
   $0.11, and a false "not achieved".
2. **Line breaks show as spaces.** Notepad separates lines with `\r`; the
   change list turns it into a space. The agent saw
   `quotation : 3000 total : 5000`, thought the new line hadn't happened, and
   pressed End+Enter, which left an extra empty line.

Proposed fix: show text values as escaped strings (`"\"3000\""`,
`"quotation : 3000\ntotal : 5000"`) in the agent's tree view, the change list
and the format note.

## Step 4 result (1 Dec 2026)

- **Text display:** values and text are shown as escaped strings, in the
  agent's tree (`screen-utils.ts` `quoted`), the engine's change list
  (`diff.rs` `quoted`) and the format note. Lone `\r` line breaks become `\n`.
- **Checker:** three lines under "Use only this evidence": escaped strings;
  formatting is shown only by a format note (a Bold button being on doesn't
  count); asked-for formatting with no note is "unclear", never "achieved".
- **Eval:** 6 new Notepad cases, built from the real line formatter: plain
  when bold was asked; bold italic; app reports no formatting; only the number
  formatted; the `"3000"` false fail; the `\r` new line.

| Run | Result |
|---|---|
| Full eval, first wording | 86/87. One dangerous pass: "no format note" → achieved, 1 in 3 |
| Formatting cases × 6, firmer wording | 30/30 |
| Full eval, firmer wording | 86/87. One false fail (below) |

**Known flaky pair, not from this plan:** "founder sum 2, part done mentally"
and "final answer typed in directly" fail about 1 in 6 (says not done on a
right answer). A/B with the new lines removed: same 22/24, plus one dangerous
pass. So it was already there, and the new lines don't add to it. It's a
judgement call about requests that don't say "in the calculator"; leave it
until it shows up in real use.

Engine: 93 tests. Agent: unit tests and `tsc` clean. Debug engine rebuilt.

## Checkpoint 2 result (1 Dec 2026)

The founder ran the basic-task list once each (not 3 times) and called it
good. About $0.06 for all five.

| Task | Result | Feed said |
|---|---|---|
| Calculator `128 × 46` | right | Verified |
| `128 × 46 + 99 − 105 × 2000` | right | Verified |
| Notepad, only `3000` bold italic | right | Verified (`bold italic "3000"; rest plain`) |
| Save as `checkpoint-test.txt` on the Desktop | right (file is there) | Couldn't confirm |
| Test form: name, Urgent, Submit | right | Verified |

Follow-ups, not done:

- **Save shows "couldn't confirm".** Honest, but the proof was there to see:
  Notepad's title changes to the file's name after a save. Probably the
  check only looked at the closed Save dialog. Not investigated.
- **The agent said "Notepad can't make only part of the text bold"**, then
  did it. That's the model remembering old Notepad, not reading the screen.
  No prompt line added: it didn't stop the task. Revisit if the model ever
  refuses or gives up because of what it remembers about an app.
- Saving to `.txt` drops the formatting (Notepad asks; the agent picked
  plain text). Correct for a `.txt`.

## Known issues from code review (2 Dec 2026, not fixed)

Found by reading the code (`/code-review high` on `hands/`), not seen in
use. The founder chose to fix them only when they show up.

1. **Typing doesn't stop if the user clicks into another window.** The rest
   of the text, Enter included, goes there (`input.rs` `send_text`). Fix:
   check every few characters that the borrowed window is still in front.
2. **If focusing the document fails, it types anyway**, into whatever has
   focus (`strategy.rs` `set_text`; the check needs `pattern_error`, which
   documents never set).
3. **Text over ~1,000 characters passes the agent's 30 s wait**
   (`engine-client.ts` `ACT_TIMEOUT_MS`); the agent retries and the text is
   typed twice. Fix: scale the wait with text length.
4. **Replacing a document with empty text doesn't clear it** (Ctrl+A, then
   nothing typed). Fix: press Delete.
5. **The format note can glue words**: bold "Total", plain space, bold
   "3000" → `bold "Total3000"` (`format.rs` `describe` drops whitespace runs
   before merging).
6. **A lone `\r` is dropped when typing** (old bug, `input.rs`): Notepad's
   line breaks are lone `\r`.

Smaller: the format read runs on every look (judge on Word); the "…" from
clipping sits inside the quotes; a change whose two sides look the same
after escaping is still listed; exactly 60 runs reads as "longer than read".
Also the `send_text` comment says ~6 ms a character; it's 20 ms.

## Open questions

1. ~~**Does Notepad keep a Bold that was switched on before typing
   starts?**~~ Yes, when the caret isn't moved (step 3).
2. ~~**Is walking format runs fast on a long document?**~~ Yes for what
   we've seen (step 2). The walk is capped at 60 runs.

Settled (30 Nov): taking the foreground is fine; the priority is getting the
main tasks working.
