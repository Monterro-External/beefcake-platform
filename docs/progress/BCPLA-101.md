# BCPLA-101 progress

Spec: [BCPLA-101](https://linear.app/monterro-demo/issue/BCPLA-101) · integration branch `feature/bcpla-101-measuring-the-intent-engine` (from `origin/develop` 5e7d37c).
Delete this file before the PR is merged.

## Rules for this run

- Each ticket: failing unit tests committed first, code after (`tdd` skill). Committed tests are not edited afterwards; if one looks wrong, stop and ask.
- Browser scenarios AS-1..AS-12 go in `tests/e2e/intent-catalogue/`, written by the Playwright planner and generator once the screens work; the healer fixes locators and timing only.
- Ticket branches: `feature/bcpla-1NN-<topic>` in worktrees beside the repo, merged into the integration branch with merge commits.

## Task graph

| Ticket | Title | Blocked by | State |
|---|---|---|---|
| 102 | Must-pass, margins of error, comparison | — | todo |
| 105 | Daily outcome report from events | — | todo |
| 106 | Outcome on the Langfuse trace | — | todo |
| 108 | One file per catalogue entry, view map | — | todo |
| 118 | "AI features" standard | — | todo |
| 103 | Latency and cost per ask | 102 | todo |
| 104 | Phrase set to 120 per language | 102 | todo |
| 109 | Signposts and Something else | 102, 108 | todo |
| 110 | Ask in two steps | 108 | todo |
| 115 | Weekly scheduled live measurement | 102 | todo |
| 116 | "Wrong?" | 106 | todo |
| 111 | Calibration, held-out phrases | 102, 104 | todo |
| 112 | View map: one Open link | 109, 110 | todo |
| 114 | Candidate model version | 103 | todo |
| 117 | Missed asks on the trace | 106, 112 | todo |
| 107 | Weekly reading, real use into phrase set | 104, 106 | todo |
| 113 | Description template, measured | 109, 111 | todo |
| 119 | Cut-offs from the measurement | 112, 113 | todo |

## Scenarios

AS-1..AS-12: not yet written.

## Log

- 2026-12-01: integration branch created; Per said go for all 18, write the phrases myself.

## Open questions

- Live measurement needs Per's keys; tickets that "set from the measurement" (113, 119) use the fake unless keys are provided.
