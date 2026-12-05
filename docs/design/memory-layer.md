# Memory Layer — Routelio

> **Spec source:** `README.md` (sections G, I) and `docs/design/vision-layer.md`,
> which names **Remember** as one of the eyes' four jobs and then hands it off.
> This file says what the **memory layer** must deliver.
>
> **Status:** Part 1 (what it's for) · Part 2 (the hard part — forgetting) ·
> Part 3 (build order) · Part 4 (what we measured, 20 Sept 2026).
>
> **The short version:** memory is built and works. It is fed almost nothing,
> because we chose the most expensive possible way to feed it — and the numbers
> in Part 4 say that choice is wrong by about 1000×.

---

# PART 1 — What the memory layer is for

## 1. In one line

Memory is **what Routelio knows that isn't on screen right now.**

The eyes answer *"what is happening"*. Memory answers *"what happened"*. They're
different systems, and conflating them is how we got here.

## 2. The jobs — and they are not one job

| Question | What it actually needs | Right tool |
|---|---|---|
| *"What was I doing 30 minutes ago?"* | Everything in a **time window**, in order | Time query over raw rows |
| *"What sites did I look at today?"* | Filter by app/type over a **time window** | Time + structured filter |
| *"Summarise what I did today"* | Compressed **periods**, not raw rows | Pre-written summaries |
| *"That error I saw yesterday"* | Find by **meaning**, time unknown | Semantic search |
| *"How do I usually deploy?"* | A durable **fact about the user** | Extracted profile |
| *"What did we decide earlier?"* | The **conversation**, not the screen | Already handled by the agent |

**The thing we got wrong:** four of these six are *time* questions. One is
semantic. We built a semantic index and pointed it at a workload that is mostly
about *when*.

This matches where the field landed. From the 2026 literature: *"recall only
returns what the query is similar to. Ask a question that does not semantically
resemble the fact you need, and the fact stays buried."* Asking "what was I
doing at 3pm" is exactly that — the answer has no semantic resemblance to the
question. It's a timestamp lookup.

## 3. What it must remember — and what it must not

**The 2.75 MB problem.** One captured VS Code window is 2,752,607 characters.
That is not what was on the screen — that's the entire editor buffer, the whole
file tree, every panel, including everything scrolled out of view.

A memory record should be **what the user saw and did**, not the complete
internal state of an application. Those differ by two orders of magnitude.

| Worth remembering | Not worth remembering |
|---|---|
| Which app, which document, which page, when | Every node of a UI tree |
| Text the user actually read or wrote | Offscreen buffer contents |
| What changed, and when it changed | The same unchanged screen, 121 times |
| Anything the user later asks about | Our own window |

## 4. The tiers — horizon decides form

Memory is not one store. Resolution should decay with age, the way human memory
does — recent things vivid, old things reduced to gist.

| Tier | Horizon | Form | Cost | Answers |
|---|---|---|---|---|
| **1. Timeline** | Hours → days | Raw text rows, FTS5 indexed, structured by app/window/time | **~free** (disk) | "30 minutes ago", "what sites today" |
| **2. Summaries** | Days → weeks | Short LLM-written summaries per period | Small, bounded | "summarise my day/week" |
| **3. Profile** | Forever | Extracted durable facts — projects, habits, preferences | Tiny | "how do I usually deploy" |

**Semantic search sits across tiers 2 and 3, not tier 1.** Embedding summaries is
cheap and searches better than embedding UI fragments — *"I was debugging auth"*
is a far better match target than a chunk of a sidebar.

**Live read is not memory.** Asking about the screen right now is the eyes'
job and already works. It doesn't belong in this layer.

## 5. The rule that unlocks it

> **Storage is free. Embedding is not.**

We conflated these. 40 minutes produced 44 MB of tree JSON — nothing, on a
modern SSD. Embedding that same content costs ~$0.26/hour, which is ~$50/month
per user, on a product that has to sell for $20.

So: **keep far more than we embed.** Raw text can live in SQLite for days at
zero marginal cost and be searched by keyword and time. Only the compressed
layers earn an embedding.

## 6. What "good" means

| Test | Target |
|---|---|
| **Honest** | Never invent a timeline. "I don't have that recorded" is a correct answer |
| **Time-accurate** | "30 minutes ago" means 30 minutes ago, in the user's local time |
| **Cheap** | Runs all day on a consumer subscription without losing money |
| **Private** | Local by default. The user can see and delete what's stored |
| **Discreet** | Some things must never be recorded at all — see Part 2 |
| **Durable** | Survives restarts. Today's memory resets are invisible to the user |

**Honest** matters most again. A memory system that confabulates a plausible
account of your afternoon is worse than one that says it wasn't watching.

## 7. Open decisions

- [ ] **Do we OCR for memory, or use the accessibility tree?** The tree is free
      and structured but records offscreen state. OCR records *what was visible*
      — a better definition of a memory — at a CPU cost, and loses layout.
- [ ] **Who writes the summaries?** A cloud call is simple and costs money
      forever. A local model (Ollama/Llama) is free after setup but is another
      dependency and another thing to install.
- [ ] **How long is raw kept?** Days? A week? This is the privacy dial as much
      as the disk dial.
- [ ] **Does memory need to be per-project** ("Study" vs "Work" zones from
      README section G), or is one timeline enough to start?

---

# PART 2 — The hard part: deciding what to forget

The vision layer's hard problem is *when to speak*. Memory's is **what to throw
away** — and it's hard for the same reason: it's a judgement call, made
continuously, that users only notice when it's wrong.

Compression is lossy **by design**. The question is never "how do we keep
everything" — Part 4 proves we can't. It's "what do we lose, and can we admit
we lost it."

## The rules

**1. Change is the signal, not time.**
121 of 370 captures were byte-identical repeats of an unchanged window. Record
when something *changes* — window switch, title change, navigation, a pause in
typing. Windows Recall does exactly this: snapshots are taken only *"while
content on the screen differs from the previous snapshot"*. A screen you stared
at for ten minutes is one memory, not three hundred.

**2. Resolution decays with age.**
Today at full detail. This week in summary. Last month as a handful of facts.
Nobody needs the exact contents of a file they opened three weeks ago, and
pretending otherwise is what makes the bill unpayable.

**3. Some things are never recorded.**
This is the one that can kill the product rather than merely annoy people.
Password fields, banking, health portals, private messages, anything in an
incognito window. Microsoft shipped Recall, got taken apart publicly over
precisely this, and had to rebuild it with filtering and encryption before it
could ship properly. We should start where they ended up.

**4. Admit the gap.**
If it wasn't recorded, say so. Never reconstruct a plausible afternoon from
window titles and present it as recall — that's the confident-wrong failure that
the vision doc says loses a user permanently.

**5. The user can see and delete it.**
A memory you can't inspect is a liability. A memory you can't delete is a
lawsuit. This is also the honest answer to "is it recording me" — *"here it is,
delete what you like."*

## Where this belongs

Forgetting is **not** a storage detail to be bolted on later. It's the thing
that decides whether the layer is affordable, whether it's trustworthy, and
whether it's legal. It gets designed with the schema, not after it.

---

# PART 3 — Build order

## Tier 0 — Stop the bleeding *(hours)*

1. **The embedding worker is stuck at tree 3 of 370** and silently does nothing.
   Whatever else we do, a stalled background worker must log loudly and expose
   its state in the UI. It failed silently for weeks.
2. **Stop embedding raw trees.** Right now every capture that gets through burns
   budget on UI noise. Turning it off costs nothing and loses nothing of value —
   the current index holds one VS Code sidebar and two captures of ourselves.

> **Why first:** both are subtractive, both are minutes of work, and until they
> happen every hour of running the app wastes money and records nothing useful.

## Tier 1 — The timeline *(the foundation)*

3. **Capture on change, not on a timer.** Window switch, title change, or a
   settle after typing. Immediately removes the 33% exact duplicates and most of
   the rest.
4. **A timeline table.** `timestamp · app · window · url · text`, FTS5 indexed.
   This is Screenpipe's model, and Screenpipe — whose entire product is screen
   memory — **does not embed screen content at all**; their only embeddings are
   for speaker ID in audio.
5. **A time-range retrieval tool.** `what_happened(from, to)` — a SQL query, no
   AI involved. This alone answers "what was I doing 30 minutes ago", which is
   the question that failed the test on 20 Sept.

> **Why here:** it makes the most common question work, and it costs
> approximately nothing to run.

## Tier 2 — Summaries

6. **Periodic compression.** Every ~15 minutes (or per work session), turn that
   period into a few sentences and store it. Answers "summarise my day" by
   reading 12 summaries instead of 8 million tokens.
7. **Embed the summaries.** This is where semantic search earns its place —
   small volume, high signal.

> **Old code to borrow from:** the raw-tree pipeline was removed in Dec 2026
> ([plan 08](../../plans/08-remove-embedding-pipeline.md)). Its last version is
> in commit `d45e820`, under `companion/services/pi-agent-service/src/`:
> `embed.ts` (OpenAI client: batching, retry, cache), `tools/hybrid-search.ts`
> (vector + BM25 merge), `schema.ts` (sqlite-vec tables).
> `git show d45e820:companion/services/pi-agent-service/src/embed.ts`

## Tier 3 — Later

- The user profile (durable facts, habits, projects)
- Project zones — Study vs Work, from README section G
- Local embeddings, so "your screen never leaves your machine" is literally true
- A memory inspector UI — see it, search it, delete it

## Not in this plan

| Thing | Why not |
|---|---|
| Embedding raw captures | Part 4. It is 1000× over budget |
| Video / screenshot storage | Screenpipe-scale disk and CPU for a capability we haven't justified |
| A knowledge graph | Interesting, and far past what we need to answer "what was I doing" |
| Audio | Separate stack, separate layer, parked on the VAD bug |

---

# PART 4 — What we measured (20 Sept 2026)

Real numbers from 40 minutes of the founder's normal work — a cybersecurity
course, a YouTube video, an assignment submission.

## What was captured

| App | Trees | Total size |
|---|---|---|
| chrome | 341 | 24.9 MB |
| **Code** | **7** | **19.3 MB** |
| explorer | 10 | 0.16 MB |
| desktop (us) | 10 | 0.12 MB |
| Acrobat, SnippingTool | 2 | 0.007 MB |

**Capture is healthy.** An earlier claim that we only ever record ourselves was
wrong — it came from a database holding 56 seconds of data, recorded while
sitting inside Routelio. Corrected here so it doesn't get repeated.

## What reached memory

```
last_embedded_uia_id = 3        (of 370)

tree 1  desktop        807 chars
tree 2  desktop      7,879 chars
tree 3  Code     2,752,607 chars  →  1,284 chunks  →  549,528 tokens
                                     daily cap is  500,000
```

**One capture of VS Code consumed the entire daily embedding budget.** The
worker stopped and embedded nothing further. The 341 Chrome captures — the
actual work — never got in. The budget resets daily, but trees 4 and 5 are also
2.75 MB VS Code captures, so it would re-stall every day indefinitely.

That is the whole reason "what was I doing past 30 mins" returned nothing.

## The economics

Measured ratio: 0.200 embedding tokens per character of tree JSON.

| Window | Tokens if embedded |
|---|---|
| The 40 minutes measured | 8,873,450 |
| Per hour | 13,178,391 |
| 6 hours | 79,070,344 |
| **Daily cap** | **500,000** |

**The daily budget lasts 2.4 minutes.** Excluding VS Code entirely, 4 minutes.
At `text-embedding-3-small` prices that's ~$0.26/hour — roughly **$2/day, $50/month
per user**, before a single LLM call, on a product that must sell for $20.

**This is not a tuning problem.** Capping tree size does not close a 1000× gap.

## Waste already visible

- **121 of 370 captures (33%)** are byte-identical repeats of the same window.
- Every capture of our own window is pure noise in a memory of the user's work.

## What this proves

1. Embedding raw screen content continuously is **economically impossible**, and
   no amount of capping changes that.
2. The expensive layer must sit on **compressed** data, not raw data.
3. The cheap layers — time queries and keyword search over raw text — answer
   most of the questions users actually ask, and cost nothing.
4. A background worker failing silently for weeks is its own bug, independent of
   all of the above.
