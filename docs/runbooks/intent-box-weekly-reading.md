# Runbook: the weekly reading of intent box traces

Every week someone who knows the gyms reads a sample of what staff typed into
the intent box, labels the mistakes from one fixed list, and marks the asks
worth keeping. An engineer turns those into phrases of the phrase set before
Langfuse deletes their traces (30 days, `TRACE_RETENTION_DAYS`). This is how
mistakes made in real use reach the measurement (Spec BCPLA-101, ADR-0010).

## Who does what

| Who | Does | Needs |
|---|---|---|
| The pilot tenants' CSM | Reads the week's queue, labels mistakes, writes the weekly note | Langfuse access to the project, role Viewer (see below) |
| The engineer on the pilot | Fills the queue on Monday, turns labelled traces into phrases | The project's three `LANGFUSE_*` settings |
| The product owner (Per) | Reads the note; decides the bar and what blocks a change | The pilot ticket |

The CSM gets the Viewer role so they can read traces and nothing more. Langfuse
may refuse a label (a score) to a Viewer; if it does, give the CSM Member in
this project only, never Admin, which can delete traces.

## Once, on a new Langfuse

```bash
LANGFUSE_BASE_URL=... LANGFUSE_PUBLIC_KEY=... LANGFUSE_SECRET_KEY=... npm run intent:reading -- setup
```

It creates a boolean score config for each mistake label and the annotation
queue `intent-box-weekly-reading`, scored with all of them. Run again, it
changes nothing. The list is `MISTAKE_LABELS` in `src/domain/intent-reading.ts`;
change it there and run setup again, never in Langfuse by hand. Locally, the
AppHost's Langfuse is on http://localhost:3300 with the keys in
`aspire-apphost/apphost.mts`.

The labels:

| Label | Score name | When |
|---|---|---|
| Wrong intent | `wrong-intent` | The first intent card was for another task |
| Card for no intent | `card-for-no-intent` | A card opened for text that should open none |
| No card when one was wanted | `no-card-when-wanted` | No card, but the text asked for an intent |
| Wrong field value | `wrong-field-value` | A field holds another value than the text states |
| Value filled the text lacked | `value-not-in-text` | A field holds a value the text does not state |
| Too slow | `too-slow` | The answer came too late to help |
| Add to phrase set | `add-to-phrase-set` | Keep this ask as a phrase |

## Every Monday: fill the queue (engineer)

```bash
npm run intent:reading -- queue --first-week   # the pilot's first week: 100 asks
npm run intent:reading -- queue                # every week after: 20 asks
```

It takes last week's asks (the ISO week before this one, Monday 00:00 to
Monday 00:00 in Stockholm) in this order: those staff reported with *Wrong?* (outcome `reported`), then missed
asks (score `missed`, BCPLA-117), then dismissed and corrected ones, then a
random sample of the rest. Every reported ask goes in, even past the size. Run
again on any day of the same week, it covers the same days and adds only what
is missing.

## During the week: read (CSM)

Open the queue `intent-box-weekly-reading` in Langfuse. For each ask, read the
masked text (`[member]`, `[email]`, `[phone]`, `[card]` stand for what was
looked up or typed), the intent cards shown and the `outcome` score. Set every
label that applies; set none when the box got it right. Set
**Add to phrase set** when the mistake is worth keeping, and say in the
comment what the box should have done. Finish the queue by Friday.

## Friday: the weekly note (CSM, with the engineer)

```bash
npm run intent:reading -- note
```

prints the counts on the asks of the week the queue was filled with: each
mistake label, given at any time up to now (today's included), missed asks per
view and the outcomes. Paste it as a comment on the pilot ticket, add the "Phrases added"
list from the last `add`, and a line on anything that stood out. Missed asks
per view are candidates for a new signpost or intent. The note is how the
product review answers where the tasks came from, what the score is now and
was a month ago, and how fast we could switch model.

## Within 30 days: real use into the phrase set (engineer)

A labelled trace is deleted 30 days after the ask, so this is the deadline.
Do it weekly, after the note.

```bash
npm run intent:reading -- drafts --lang sv     # --lang when every ask is in one language
```

writes every trace labelled **Add to phrase set** in the last 30 days to
`data/phrase-drafts/<today>.json` (never committed), with each mask replaced by
a seed value (a seed name, email address, phone number or card id) and the
trace's day as `source`. Labelled traces already in the phrase set are left
out. In each draft set:

- `lang` and `kind` (the phrase kinds of the glossary);
- `expect` (the intent id, or null for a kind that opens no card), and
  `signpost`, `view`, `role` or `typed` where the kind needs them;
- `mustPass`: true when the mistake was costly. A must-pass phrase from real
  use must come out right in full, every run.

Delete a draft that should not become a phrase. Then:

```bash
npm run intent:reading -- add data/phrase-drafts/<today>.json
```

appends each completed draft after the last phrase of its language, held out
or tuning so a third of each language and kind stays held out (within one
phrase). Drafts it cannot take stay in the file with the reason. Open a pull
request with `tests/intent-phrases/phrases.json` and a measurement
(`CODING_STANDARDS.md`, AI features), and link it from the weekly note.

The Langfuse dataset `intent-phrases` is a copy of the phrase set: every
measurement upserts every phrase into it (`datasetItem()`). Never add a phrase
in Langfuse only.

## Harder phrases

Once every language passes everything (every rate at the bar and no must-pass
phrase wrong), add harder phrases from real use: the asks the box nearly got
wrong, two asks in one, typos and short forms. A phrase set that never fails
stops noticing changes; the Monterro guide to AI evals (p. 17) cites Uber
finding a set that passes 70 to 90% more useful than one that always passes.

## When something fails

- `setup` says "to fix": a label exists in Langfuse with another type, or the
  queue lacks a label. Archive the odd score config, or add the label to the
  queue, in Langfuse, and run setup again.
- `queue` says there is no queue: run setup first.
- Langfuse cannot be reached: nothing is half done except `queue`, which says
  how many it added; run it again.
