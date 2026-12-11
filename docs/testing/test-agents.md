# Test agents in this repository

The rules the Playwright planner and generator follow here, on top of their
generated definitions in `.claude/agents/`, `.codex/agents/` and
`.github/agents/`. Each definition ends with a line pointing to this file. A run
of `npx playwright init-agents` removes that line: add it again by hand.

## Planner

- Read `docs/testing/pr-evidence.md` and `docs/test-tags.md` first: the Gherkin on the BCPLA Spec issue
  names the scenarios, and each test title equals its scenario name, id included.
- A step on a screen that is not built yet is marked `(not built yet - from the Spec)`, and its test is
  tagged `@wip`.
- Setup data comes from the seed. Look a persona up through `tests/e2e/helpers.ts`; a jobs step runs an
  existing `npm run jobs:*` script (see `package.json`).
- Open questions go in the plan's overview text, as a numbered list. Every suite in `planner_save_plan`
  becomes tests, so a suite holds test cases only.
- Finish with `browser_close`. An open page keeps logging the dev server's reloads into
  `.playwright-mcp/`, and a page left open after the run has caused a rebuild loop.

## Generator

- Take setup data from the seed through the lookups in `tests/e2e/helpers.ts`, which open the database
  read-only. When a scenario needs a row the seed lacks, stop and report it: the seed gains it (see the
  `helpers.ts` header), not the test.
- A test for a screen that is not built yet carries `@wip`, which CI leaves out.
- Run each test with `test_run` right after writing it. Fix it until it passes, or tag it `@wip`
  when the screen is not built yet. A test that has not run is not done.
- Finish with `browser_close`, for the same reason the planner does.
