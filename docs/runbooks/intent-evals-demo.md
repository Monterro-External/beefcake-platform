# Runbook: the intent box evals demo

A walk through the loop that improves the intent box, on one machine, with
the fake intent engine: nothing leaves the machine and no model key is needed.
It is written for showing other teams how evals and Langfuse work together; the
same commands are the real workflow with the live engine (ADR-0010, ADR-0011).

The loop, and the Langfuse feature each step uses:

| Step | What happens | Langfuse |
|---|---|---|
| 1. Use | Staff type into the intent box; every ask is a trace, masked | Tracing |
| 2. Verdict | Confirm, Wrong?, a page opened by hand become scores on the trace; a judge model scores it too | Scores, LLM-as-a-judge evaluator |
| 3. Review | Someone who knows the gyms labels the week's mistakes | Annotation queue, score configs |
| 4. Keep | Labelled asks become phrases of the phrase set | (traces read back) |
| 5. Measure | The phrase set runs through the ask; each phrase is scored | Dataset, dataset runs |
| 6. Change | One change, such as a description, measured again and compared | Runs side by side |
| 7. Decide | The pull request quotes the summary; the bar decides | (result files in git) |

## Before the demo

```bash
npm run aspire:start                                     # the site on :3000, Langfuse on :3300
npm run db:reset -- --scale small --today $(date +%F)    # stop the AppHost first; see below
```

Asks are logged at the site's day, the seeded `today`, so seed around the real
day or Langfuse's "Past 7 days" shows nothing. `db:reset` replaces the
database, so back it up first. Stop the AppHost (`aspire stop`) and wait until
`lsof data/beefcake.db` shows nothing, then copy it with SQLite's backup, which
takes the changes still in `beefcake.db-wal` as well (the database runs in WAL
mode, so a plain file copy can miss them):

```bash
mkdir -p data/backups && sqlite3 data/beefcake.db ".backup data/backups/beefcake-$(date +%F).db"
```

Reseed, then start the AppHost again. After the demo, stop it and copy the
backup back over `data/beefcake.db`, deleting any `beefcake.db-wal` and
`beefcake.db-shm` beside it.

Every command below that talks to Langfuse needs its settings in the shell:

```bash
export LANGFUSE_BASE_URL=http://localhost:3300 LANGFUSE_PUBLIC_KEY=pk-lf-beefcake-local LANGFUSE_SECRET_KEY=sk-lf-beefcake-local
```

Langfuse: http://localhost:3300, log in as `dev@beefcake.local` /
`beefcake-local`, project Beefcake platform.

## 1 and 2. Use, and the staff's verdict

```bash
npm run intent:traffic                    # 40 asks at Puls Träning; --times 3 for more
```

Simulated staff (`src/intent-demo/traffic.ts`) ask through the site's own
route, as front desk and owner, in all five languages, and answer each intent
card as staff would: a right card is confirmed, a wrong one gets Wrong?, and
when nothing useful opened the page they wanted is opened by hand (a missed
ask). It prints each ask and its verdict.

Show in Langfuse, Tracing, filter name `intent.ask`:

- A trace holds the masked text, the intent cards with their probability, each
  field's state and the two model calls with time and tokens. No name, email
  or phone number is stored.
- The scores `outcome` (confirmed, corrected, dismissed, reported) and `missed`
  (the view opened by hand) on the trace: the verdict of the person, not of a
  model.

The masking is deliberately broad: every typed word that found a member is
masked, so "book a table for the party" is stored as "book a table [member] the
party" when a member's name starts with "For". Reviewers read around it.

## 2b. A judge's verdict, beside the staff's

An LLM-as-a-judge evaluator in Langfuse scores every `intent.ask` trace with
`judge_right_card`: 1 when the top card fits the typed text, or when no card
was shown and no intent fits; 0 otherwise. It needs a model key, so it is set
up by hand, once per Langfuse:

1. Settings, LLM Connections: an OpenAI-compatible connection. Here Grunden,
   base URL `https://api.grunden.ai/v1`, custom model
   `deepseek-v4.1-flash-1214` (it supports tool calling, which the judge needs).
   Make it the default evaluation model. v3 also takes it as
   `PUT /api/public/llm-connections`; it has no public API for evaluators.
2. Evaluators, Set up evaluator, LLM as a judge: name `judge_right_card`,
   numeric score, the prompt below, reasoning "Explain in one sentence which
   intent the text asks for and whether the top card matches it", output
   "Return 1 if the decision is right and 0 if it is wrong".
3. Run on Traces (Langfuse calls it legacy: the intent box logs an ask as a
   trace, not as an observation), filter name `intent.ask`, new and existing
   traces. Map `{{input}}` to the trace's Input and `{{output}}` to its Output.

```text
You judge the intent box of a gym management product. Staff type what they want to do, and the box shows intent cards. Each card opens one action. Member names in the text are masked as [member], and some ordinary words may be masked too.

The intents:
- freeze-subscription: pause a member's subscription for a number of months.
- end-freeze: end a member's freeze early, or remove a booked one.
- change-setting: the owner changes one of the gym's numeric settings, such as the notice period or the number of payment retries.
- register-member: sign up a new member joining today.
- find-member: look up a member, or the text is only a name, email, phone number or card id.
- show-subscription: see a member's subscription, its plan, price and status.

When the text asks to look at something that is none of these actions (a list, a report, a payment run, the class schedule) or is off topic, no card is the right answer.

Staff typed:
{{input}}

The cards shown, top card first. An empty list means no card was shown:
{{output}}

Score 1 when the top card is the right action for the text, or when no card was shown and no intent fits. Score 0 when the top card is the wrong action, or when no card was shown although one intent clearly fits.
```

Show in Langfuse: a trace with both `outcome` and `judge_right_card`, and the
judge's reason in the score's comment. Then the two side by side; on the local
data (861 traces):

| Staff | Judge 1 | Judge 0 |
|---|---|---|
| confirmed or corrected | 19 | 0 |
| missed | 19 | 44 |
| reported (Wrong?) | 24 | 5 |
| dismissed | 130 | 15 |

They agree on confirmed, and mostly on missed: the 19 are asks such as
"settings", where staff wanted a view and no card was the right answer. They
disagree on Wrong?: the cards opened for "show [member]'s subscription" and
"register new member …" were right, so a judge finds noise in the staff's
verdicts, and the staff find what the judge cannot see, such as a missing
view. The judge decides cards only, never the view link. Dismissed says
nothing about right or wrong.

The judge sends the masked text to the model's vendor. Grunden is already a
sub-processor of the intent box; another vendor needs approving first.

## 3. Review

```bash
npm run intent:reading -- setup                          # once: the labels and the queue
npm run intent:reading -- queue --first-week --now 2026-12-21
```

`queue` takes last week's asks: reported, missed, dismissed and corrected
first, then a random sample. `--now` reads as if it were that day, so a demo on
any weekday can queue this week's asks: give the coming Monday.

Show in Langfuse, Annotation queues, `intent-box-weekly-reading`: open an ask,
label it from the fixed list (Wrong intent, No card when one was wanted, …) and
tick Add to phrase set on the ones worth keeping. Then:

```bash
npm run intent:reading -- note --now 2026-12-21          # the week in numbers, for the ticket
```

## 4. Keep

```bash
npm run intent:reading -- drafts --now 2026-12-21        # labelled asks as phrase drafts
npm run intent:reading -- add data/phrase-drafts/<day>.json
```

Each draft has the masks replaced by seed names. Set `lang`, `kind`, `expect`
and `mustPass` on each, then `add` appends them to
`tests/intent-phrases/phrases.json`, a third held out. Mistakes from real use
are now test cases. In a demo, show the drafts file and stop there: the phrase
set is committed and reviewed.

## 5. Measure

```bash
npm run intent:measure -- --fake --langfuse --runs 1 --label baseline
```

The phrase set (600 phrases) through the intent box's own ask, scored per
phrase, about 45 seconds against the fake. It writes the result and its summary
to `data/intent-measure-fake/` and logs to Langfuse: the dataset
`intent-phrases` (one item per phrase, with the expected answer) and a dataset
run named after the day, the model versions and the label, followed by the
start of the run's id, so two runs on one day stay apart.

Show the summary: right intent first per language with its margin of error,
wrong cards, the must-pass phrases that are wrong (`open the payment runs`
opens a Change a setting card), and the bar. Then in Langfuse, Datasets,
`intent-phrases`, the run: each item's trace and its scores (`right_intent`,
`wrong_card`, …).

## 6. Change, and measure again

The fake ranks intents by the words a text shares with each description, as
the live model reads them, so a description change moves its answers. The
example: Change a setting's description says "the number of payment retry
attempts", so "open the latest payment run" picks it over the Payments view.

```bash
# in src/domain/intent-catalogue/intents/change-setting.ts:
#   "the number of payment retry attempts" -> "how many times a failed charge is retried"
npm run intent:measure -- --fake --langfuse --runs 1 --label "change-setting without payment"
git checkout src/domain/intent-catalogue/intents/change-setting.ts   # the demo change is not kept
```

The summary compares itself with the last result: 6 must-pass phrases wrong
become 5, with no regressions. In Langfuse, select both runs of the dataset and
compare them: per item, which phrases changed.

Do not keep the change: tuned on the fake, it proves the loop, not the live
models. A real change is measured with `INTENT_ENGINE=live npm run
intent:measure` and your own keys.

## 7. Decide

A pull request that changes a description, a cut-off or a model version
commits the live result file and quotes its summary. The bar
(`INTENT_BAR` in `src/domain/intent-evals.ts`) and the must-pass phrases
decide; the weekly scheduled measurement opens an issue when it drops
(`docs/runbooks/intent-measurement-alert.md`).

## Not in this demo

- The judge on the phrase set: the measurement scores against expected
  answers, which needs no judge. The judge is for real use, where there is no
  expected answer.
- Langfuse prompt management: the descriptions live in code
  (`src/domain/intent-catalogue/`), reviewed in pull requests (ADR-0011).
- A Langfuse dashboard: build one by hand in the UI if wanted, from the
  `outcome` and `missed` scores by day.

## For another product

The parts to copy, whatever the model does:

1. Trace every model call with the user's input, masked, and what was shown.
2. Turn what the user did next into a score on that trace: accepted, corrected,
   rejected, went elsewhere.
3. Read a sample every week with a fixed list of mistake labels.
4. Turn the mistakes into test cases with expected answers, a third held out.
5. Run the set before every change, compare with the last run, and gate on it.
