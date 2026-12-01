# 11. The intent catalogue holds names and descriptions, and asks in two steps

- Status: accepted
- Date: 2026-12-01
- Deciders: Per Hassle

## Context

The decision model chooses among the six intents only. Probabilities over a
closed set add up to 1, so an on-topic text outside the six (give notice, book a
class, who has not paid) passes the on-topic check and lands on the nearest
intent. The decision model is often sure of a wrong pick: on 1 December
"vis mettes medlemskab", an ask to show a subscription, went to Cancel at 0.61
to 0.73, well above the 0.40 at which an intent card appears. That one was an
in-catalogue ask losing to a neighbour, which a description fixes. For texts
outside the catalogue, a cut-off on the top probability caught only 52% in
CLINC150, and a bare "none of these" option is one models avoid
(`docs/research/intent-no-match.md`).

Each pause in typing also asks every field question of every intent in one
request, so every intent added makes every ask larger, whether or not its
intent card is ever shown.

Accuracy and out-of-scope detection both fall as the options grow: from 5 to 40
intents, one study saw out-of-domain recall drop from 89% to 33%. The eleven
tenant views are therefore not added to the same question.

## Decision

- The **intent catalogue** is a list of entries, each with a name, a
  description and the **view** where staff do the task. An entry is an intent,
  which also has a body (kind, fields, roles) and builds an intent card, or a
  **signpost**, which has none. *Something else* is one more entry, last.
- The decision model sees names and descriptions only, like a skill's name and
  description. Asking takes two steps on each pause:
  1. **Choose**: the on-topic check, the personal-data question, the intent
     catalogue, and, as a separate question, the **view map**.
  2. **Fill**: the field questions for the intent cards shown, at most three.
     When the cards shown are the same as on the last pause, both steps go in
     one request; only a new winner waits for step 1 before step 2.
- A signpost or *Something else* winning opens no intent card. When no intent
  card opens after an on-topic yes, the view map's winner may offer one view
  link, to a view the staff user's role may open.
- Each description follows one template: the task in the glossary's words; the
  words staff type for it, from the phrase set; and, for an entry the
  measurement shows being confused with another, "Not this task: …" naming the
  other.
- Entries are TypeScript data in `src/domain/`, one file per entry, collected
  in one registry. Their shape borrows WebMCP's tool shape (name, description,
  typed inputs, read-only for know intents). We do not emit schema.org `Action`
  or JSON-LD: the tenant surface is behind sign-in and schema.org has no place
  for fields, roles or option criteria. A unit test fails when a tenant page has
  no view, or a view names a page that does not exist.

## Consequences

Adding a page to the intent box is a view entry: name, description, area,
permission. Adding a task staff ask for but the box cannot do is a signpost.
Neither adds a field question to any ask.

Every entry added takes probability from the others, so `INTENT_THRESHOLDS.appear`
is measured again whenever the catalogue changes, and a description rewrite and a
cut-off change never go in the same pull request.

A second request on a new winner adds about one decision-model round trip
(p50 160 ms on 1 December) before the fields fill. The intent card opens on the
step 1 answer with skeleton fields, as it already does before typed details are
read (ADR-0010).

A view link can tell a staff user that a page exists. Only views their role may
open are offered, so it tells them nothing the nav does not.
