# Runbook: the weekly intent measurement alerted

You are here because an issue labelled `intent-measurement` was opened or
updated. The weekly workflow (`.github/workflows/intent-measurement.yml`,
Monday 05:00 UTC on `develop`) measured the intent engine against the live
models and found a must-pass phrase wrong, or a language whose phrases were
right in every run of the last committed result and are not now (ADR-0010).

The important thing to hold on to: nothing on `develop` changed the models.
The model versions are pinned in code, so a drop with no merged change to the
phrase set, an intent's wording, a threshold or the catalogue usually means the
vendor changed the model behind the pinned version name, or the run was
unlucky. The intent box keeps running meanwhile; nothing is blocked.

## Re-run it by hand

Actions → **Weekly intent measurement** → **Run workflow** on `develop`, or:

```bash
gh workflow run intent-measurement.yml --ref develop
gh run watch
```

A second run updates the same issue with a comment. If the second run is clean,
the first was variation between runs: note that on the issue and close it.
Phrases that flip between runs are listed as unstable in the summary; they are
candidates for rewording, not an incident.

## Compare with the last committed result

Download the run's summary and result file:

```bash
gh run download <run-id> -n intent-measurement
```

The summary's "Compared with the last measurement" section names the committed
file it was compared with in `tests/intent-phrases/results/` and lists the
regressions phrase by phrase. Check:

- The model versions in the summary are the ones in that committed file. If not,
  someone changed a pin without a measurement: that pull request is the cause.
- `git log --since <day of the committed file> -- tests/intent-phrases src/domain/intents.ts src/integrations/intent`
  shows nothing merged that should have been measured.
- In Langfuse, the run's experiments beside the committed one's, phrase by
  phrase (when the workflow has the Langfuse keys).

## Re-measure in a pull request

Once the drop is real, measure on a branch from `develop` with your own keys,
as for any change that is measured (`CODING_STANDARDS.md`, AI features):

```bash
npm run db:reset -- --scale small
INTENT_ENGINE=live npm run intent:measure -- --label "vendor drift"
```

Commit the result file and its summary, quote the summary in the pull request
and link the issue. If the fix is a change (rewording an intent, a threshold, a
new pin measured as a candidate version), that pull request carries the
measurement after the change. Close the issue once it is merged: the next
committed result is what the weekly run compares with, and the next alert opens
a new issue.

## Rewrite the descriptions or move the cut-off

The summary's "Calibration and the cut-off" section reads tuning phrases only;
"Held-out phrases" gives one number per language and lists no phrase (BCPLA-111,
ADR-0011). Decide from tuning phrases, then accept on held-out ones:

- Errors piled on one pair of intents (the misses name the same two intents):
  rewrite those descriptions to the template, with "Not this task: …".
- Right picks at low probability (the reliability table's low bins are mostly
  right), or errors spread evenly over intents: move the cut-off. The summary
  names the lowest cut-off that keeps wrong cards at or under 2% with every
  must-pass phrase right on tuning phrases, and whether held-out phrases accept
  it (`chooseCutOff()` in `src/domain/intent-calibration.ts`).
- Never both in one pull request: a rewrite and a cut-off change are measured
  apart. Never tune on a held-out phrase, and never move a phrase between
  tuning and held-out to make a change pass.

## When the workflow itself fails

The job fails only when nothing was measured (the measurement exits 1, such as
a seed that did not build), or when the issue could not be written. The failing
step's log says which. Keys the vendor refuses do not fail the job: every ask
comes back unanswered, which the summary shows and the must-pass check alerts
on. With no vendor keys among the
repository secrets the workflow measures the fake and opens no issue; the
secrets it reads are listed in `docs/gitflow.md`, CI and repository settings.
