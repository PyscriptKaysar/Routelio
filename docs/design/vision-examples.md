# Vision Layer — Real Examples

> Scenarios written as they'd actually happen: real user, real AI, real words.
> Companion to `vision-layer.md`. Spec source is `README.md`.
>
> Each one is tagged with **can we actually do this?** so we stay honest.
>
> **Status:** Scenarios 1–3 — Individuals (student / self-learner / professional).
> Scenario 4 — Businesses.

---

## Scenario 1 — "Take notes on this lecture"

**Who:** Maya, 2nd-year uni student
**Screen:** recorded lecture playing in a browser tab, lecture slides PDF open behind it
**Mode:** Study / Coach

---

**Maya:** yo i'm about to watch this bio lecture, can you take notes while i watch

**Routelio:** Yeah, got it. I'll keep notes and stay quiet unless something
looks important. Just say "done" when it's over.

*[Lecture plays. Routelio watches the slides and follows what the lecturer is
saying. It writes nothing to the screen — Maya is watching, not reading.]*

*[18 min in — lecturer says "this bit comes up in the exam every year."
Routelio marks it. **Does not interrupt.**]*

---

*[31 min in — Maya pauses the video]*

**Maya:** wait what's the difference between the two things he just put up

**Routelio:** The slide's showing glycolysis on the left, Krebs cycle on the
right. Glycolysis is the first step and doesn't need oxygen. Krebs comes after
and does. He's about to say the second one makes way more ATP.

**Maya:** ok cool

*[Maya hits play again. Routelio goes quiet.]*

---

*[Lecture ends]*

**Maya:** done

**Routelio:** Here's what I got — 6 main points, and one thing he said would be
on the exam.

> **Cell Respiration — Lecture 7** (52 min)
>
> 1. **Glycolysis** (4:20) — glucose → pyruvate, no oxygen needed, net 2 ATP
> 2. **Krebs cycle** (11:05) — needs oxygen, happens in the mitochondria
> 3. **Electron transport chain** (23:40) — where most of the ATP comes from
> 4. ⭐ **(18:30) "Comes up in the exam every year"** — be able to compare
>    aerobic vs anaerobic yields
> 5. **Fermentation** (35:12) — what happens when there's no oxygen
> 6. **Slide 22 was skipped** — he said "read it yourself"

**Routelio:** Want me to quiz you on this now, or leave it for tomorrow?

**Maya:** tomorrow

**Routelio:** Cool. I'll bring it up tomorrow.

---

### What the eyes had to do

- **Watch continuously for ~50 min** without being asked anything
- **Read the slides** — the content is pixels, video frames
- **Hear the lecturer** — the exam hint was *spoken*, not written on a slide
- **Know when to shut up** — it noticed something important at 18 min and
  still didn't interrupt
- **Answer on demand mid-way** — read the slide on screen *right now*
- **Keep timestamps** so notes point back into the video
- **Remember it tomorrow** — the quiz is a new session

### Can we actually do this?

| Piece | Status | Note |
|---|---|---|
| Reading slides / video frames | ❌ **not built** | Pixels. Needs screenshot + vision model |
| Hearing the lecturer | ❌ **not built** | Audio + transcription. Parked |
| Watching continuously | ❌ **not built** | Engine only reads the focused window on a 2s poll |
| Knowing when *not* to speak | ❌ **not built** | No "decide to speak" logic exists |
| Answering about the current slide | ⚠️ **partly** | Works for app UI, not for a video frame |
| Timestamps | ✅ **yes** | We already store capture times |
| Remembering until tomorrow | ✅ **yes** | The timeline (SQLite) keeps it |

### What this scenario teaches us

**The flagship student use case is blocked on audio, not vision.** The most
valuable moment in the whole scenario — the exam hint at 18:30 — was
*something the lecturer said out loud*. No amount of screen reading gets it.

Second: **restraint is a feature.** Routelio found something important and
deliberately stayed silent. Knowing when *not* to talk may matter more than
knowing when to.

---

## Scenario 2 — "Why won't this thing connect?"

**Who:** Dan, teaching himself to build a web app. Third week. Not a developer.
**Screen:** VS Code with his code, a terminal underneath showing a red error,
a browser tab with a tutorial
**Mode:** Coach

---

*[Dan runs his app. The terminal spits out red text. Then nothing happens — he
doesn't type, click, or switch windows for about 40 seconds. The machine just
sits there.]*

**Routelio:** That error's a connection one — want me to walk you through it,
or you wanna take a crack first?

**Dan:** bro i have no idea what that even says

**Routelio:** Fair. The line that matters is this bit:

> `Error: connect ECONNREFUSED 127.0.0.1:5432`

`127.0.0.1` is your own computer. `5432` is the door Postgres normally sits
behind. "Connection refused" means your app knocked and nobody answered.

So — what do you reckon that means about your database?

**Dan:** that its like broken?

**Routelio:** Close, but gentler than that. Nothing's broken. Nobody's home.
The database just isn't running.

**Dan:** ohhh. so i just start it?

**Routelio:** Yep. Want to do it, or want me to?

**Dan:** i'll do it, tell me what to type

**Routelio:** In that terminal: `docker compose up -d db`

*[Dan types it. Waits. Runs his app again. Terminal goes green.]*

**Dan:** LETS GO

**Routelio:** Nice. And heads up — that's the second time this week you've hit
this one. It happens every time you restart your laptop, because the database
doesn't come back up on its own. Want me to show you how to make it
auto-start, or leave it?

**Dan:** nah leave it for now

**Routelio:** Cool, it's in your notes if you want it later.

---

### What the eyes had to do

- **Notice he was stuck** — red text on screen + 40 seconds of *no activity at
  all* (no typing, no clicking, no switching). Nobody asked it anything
- **Read the actual error text** out of the terminal, not a guess
- **Know which app is which** — the error is in the terminal, not the editor
  or the tutorial tab
- **See that it worked** afterwards — the terminal went green
- **Remember last time** — "second time this week" came from memory
- **Not fix it** — it could have. It asked instead

### Can we actually do this?

| Piece | Status | Note |
|---|---|---|
| Reading terminal text | ✅ **yes** | Terminals expose text via UIA |
| Knowing which window is which | ✅ **yes** | We track windows already |
| Coaching dialogue | ✅ **yes** | LLM does this well |
| Remembering last time | ✅ **yes** | Memory layer exists |
| Noticing he's stuck | ❌ **not built** | Needs a watch loop + "is he stuck?" judgement |
| Seeing that it worked after | ⚠️ **partly** | We capture after, but nothing compares before/after |
| Offering to fix it itself | ⚠️ **partly** | Action layer exists, not reliable yet |

### What this scenario teaches us

**This one we can nearly build today.** Compare it to Scenario 1 — that was 5
of 7 pieces missing, all of them big (audio, vision models, video). Here it's
4 of 7 already working, and the gaps are smaller.

The reason: **Dan's screen is all structure.** Terminal, editor, tabs — the
accessibility tree reads that natively. Maya's screen was video and speech,
which it can't see at all.

Second: **"stuck" was detected by absence.** Not by anything appearing — by
red text plus 40 seconds of *nothing happening*. Doing nothing is a signal.
That's a different kind of watching than "what changed on screen."

But it's a **weak** signal, and we should be honest about that. He might have
been reading the error properly (which we'd be rude to interrupt), thinking, or
getting a coffee. See `vision-layer.md` Part 2 — when to speak.

Third: **the teaching moment was one question.** "What do you reckon that means
about your database?" — that's the entire difference between Routelio and
pasting the error into ChatGPT. It cost one sentence.

---

## Scenario 3 — "What was I doing on Friday?"

**Who:** Priya, ops at a small company. Not technical.
**Screen:** Monday morning, laptop just opened. Nothing meaningful open yet.
**Mode:** Co-Pilot

---

**Priya:** morning. what was i in the middle of on friday?

**Routelio:** You spent most of Friday afternoon on the Q3 supplier report.
You'd filled in everything except the shipping costs — you were waiting on
numbers from Marcus before you could finish that column.

**Priya:** ohh right. did he ever send them

**Routelio:** Yeah, Friday 5:48pm, after you'd shut down. It's sitting in your
inbox — subject line "shipping Q3, sorry for the delay."

**Priya:** oh thank god. ok

*[She opens the email, starts working. Twenty minutes pass. Routelio says
nothing.]*

---

**Priya:** hey random q — sometime last week i saw a pricing table with tiered
discounts on it. i can't remember where. do you know the one?

**Routelio:** Wednesday afternoon, in the browser — a supplier portal, the
Henderson one. Tiered discounts starting at 500 units. You had it open about
ten minutes then switched to email.

**Priya:** YES that one. thank you

---

### What the eyes had to do

- **Have been watching on Friday** — nobody asked a question then. It had to
  already be recording
- **Summarise a whole afternoon** into "you were on the supplier report,
  blocked on shipping costs" — that's meaning, not a screenshot
- **Understand she was *blocked*** — not just what was on screen, but why she
  stopped
- **Notice the email arrived** after she'd gone home
- **Find one thing by a vague description** — "a pricing table with tiered
  discounts", no app name, no date
- **Remember across days**, not within a session

### Can we actually do this?

| Piece | Status | Note |
|---|---|---|
| Knowing which apps/windows were open Friday | ✅ **yes** | `frame_context` stores this |
| Searching past screens by description | ⚠️ **partly** | `search_memory` matches words, not meaning — semantic search comes with Tier 2 |
| Remembering across days | ✅ **yes** | It's all in SQLite |
| Summarising "what you were working on" | ❌ **not built** | We store raw trees. No summaries over time |
| Understanding she was *blocked* | ❌ **not built** | Needs intent, not content |
| Noticing the email arrived | ❌ **not built** | Needs the watch loop |
| Finding the pricing table | ⚠️ **depends** | Fine if it was text in the page. Blind if it was an image or PDF |

### What this scenario teaches us

**Recording is not remembering.** This is the big one. We already capture
everything and can search it — but "what was I doing on Friday?" isn't a
question about any single frame. It's a question about **meaning over hours**.
Raw capture can't answer it no matter how much we store. We need
**summaries over time**, not just more rows.

Second: **the best moment needed no vision at all.** "Marcus sent them at
5:48pm" — pure memory plus noticing. That's the moment that makes her trust it,
and the eyes contributed nothing new.

Third: **notice how little it talked.** Three exchanges across a whole morning,
every one of them started by Priya. Compare Dan, who got interrupted on
purpose. Same product, opposite behaviour — because the mode and the moment
were different.

---

## Scenario 4 — "Watch me do one, then do the rest"

**Who:** Yusuf, runs a small steel supply business. 40 invoices to enter.
**Screen:** supplier invoice PDFs in one window, the company's old internal
database app in the other — custom Windows software, no API, nobody left who
built it
**Mode:** Shadow → Autopilot

---

**Yusuf:** i've got 40 of these to put in. watch me do one and then you do the rest

**Routelio:** Go for it. I'm watching — do it exactly how you normally would.

*[Yusuf opens invoice #1. Reads off the PDF, clicks "New Entry" in the
database app, types the supplier name, invoice number, date, amount. Picks
"Steel — flat bar" from a dropdown. Clicks Save. Takes him about 90 seconds.]*

**Routelio:** Ok, I think I've got it:

> 1. Click **New Entry**
> 2. **Supplier** ← the name at the top of the invoice
> 3. **Invoice no.** ← top right
> 4. **Date** ← you typed it as DD/MM, not what's printed on the PDF
> 5. **Amount** ← the total at the bottom, without the VAT line
> 6. **Category** ← you picked "Steel — flat bar"
> 7. **Save**

One thing I'm not sure about — was the category from the invoice, or do you
just know that supplier only sends flat bar?

**Yusuf:** good q. its on the invoice, second column. read it from there

**Routelio:** Got it. Want me to do the next one while you watch, before I
take the rest?

**Yusuf:** yeah do that

*[Routelio does invoice #2. Yusuf watches it fill each field and save.]*

**Yusuf:** perfect. go

---

*[It works through them. Yusuf goes to do something else.]*

*[Invoice #17. The supplier is "Nordane Steel". The dropdown doesn't have it.
Routelio stops.]*

**Routelio:** Stopped on #17 — supplier says **Nordane Steel**, but that's not
in your supplier list. Closest thing in there is **Nordane Steels Ltd**.

Same company, or do you want a new one added?

**Yusuf:** ah same company, they just write it differently. use nordane steels ltd

**Routelio:** Done. Should I do that automatically if it comes up again, or
stop and check each time?

**Yusuf:** if its that close then just do it, but tell me after

**Routelio:** Fine. I'll match near-misses and list them at the end.

---

*[Twenty minutes later]*

**Routelio:** All 40 in. Three things for you:

> - **#17, #24** — supplier written differently, matched to Nordane Steels Ltd
> - **#31** — amount was negative. That's a credit note, not an invoice.
>   I skipped it rather than guess
> - Everything else went in clean
>
> Full log if you want to check any of them.

**Yusuf:** thats the credit note yeah, ill do that one myself. nice

---

### What the eyes had to do

- **Watch him do it once** — every click, every keystroke, in order
- **Read the invoice PDF** — supplier, number, date, amount, category
- **Read the database app UI** — field names, the dropdown's actual contents
- **Notice he changed the date format** — what he typed ≠ what was printed
- **Notice the dropdown didn't contain the value** — before typing anything
- **Spot that #31 was negative** and understand that means something different
- **Check each save actually worked**, 40 times, unsupervised

### Can we actually do this?

| Piece | Status | Note |
|---|---|---|
| Reading the database app UI | ✅ **yes** | Old custom Windows apps have great accessibility trees |
| Reading dropdown contents | ✅ **yes** | UIA lists the items |
| Typing into fields / clicking | ⚠️ **partly** | Action layer exists, not reliable enough yet |
| Reading the invoice PDF | ❌ **not built** | It's pixels. Needs OCR |
| Watching him do it once | ❌ **not built** | No click/keystroke capture at all. Engine polls every 2s |
| Knowing to stop and ask | ❌ **not built** | No "am I sure?" logic |
| Learning the rule he gave | ❌ **not built** | Nowhere to store a learned rule |
| Verifying each save landed | ⚠️ **partly** | We capture after, nothing compares before/after |
| The end-of-run log | ⚠️ **partly** | We log to console, nothing user-facing |

### What this scenario teaches us

**The gaps are in different places than the individual ones.** Maya and Dan
kept pointing at *watching and noticing*. Yusuf points at **acting reliably**
and **shadow mode**. The eyes are mostly fine here — a crusty internal Windows
app is the *best* case for the accessibility tree, and the worst case for the
pixel-based competitors.

**OCR's real home is business documents, not lecture slides.** This answers the
open question in `vision-layer.md` Part 1. The invoice PDF needs *exact values*
— supplier, number, amount — where being 1 digit off is a disaster. That's OCR
(local, free, precise). A lecture diagram needs *meaning*, which is the vision
model. They're not tiers of the same thing at all — they belong to different
customers.

**Stopping is the product.** Anyone can write something that fills 40 forms.
What makes it sellable is that it **refused to guess on #17 and #31**. An agent
that quietly gets invoice #31 wrong is worse than no agent — now you don't
trust any of the other 39.

**"Do one while I watch" should be a standard step.** Not something Yusuf asked
for — the right default before any unsupervised run. Cheap to build, and it's
the difference between a demo and something a business actually turns on.
