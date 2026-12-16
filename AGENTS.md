# AGENTS.md

Shared repository instructions for all coding assistants and contributors.
Keep project rules here and in the linked docs, independent of the tool used.

Be extremely concise.
End each plan with the open questions.

Gym management SaaS for ~340 Nordic gym operators (SE, NO, FI, DK): members,
subscriptions, classes, payments, door access, reporting. One Next.js app
serving three surfaces, one SQLite file, three scheduled jobs, two door-hardware
adapters. A tenant is worth 30k SEK to 4 MSEK a year; ten key accounts are ~35%
of ARR, so size every report, export and job against Nordic Fitness Group
(15 sites, ~22,000 members).

Read `docs/agents/rules.md` before the first change: it holds the rules that
have caused incidents and the files to leave alone. Before changing an area, read
its section of `CODING_STANDARDS.md`. This file is the map.

## Stack

- Next.js 15 App Router, React 19, TypeScript `strict` + `noUncheckedIndexedAccess`.
- Drizzle ORM on better-sqlite3. Schema in `src/db/schema.ts`, SQL migrations in `src/db/migrations/`.
- Tailwind 4; tokens in `tokens/tokens.json`; components in `src/components/ui`.
- Vitest unit tests in `tests/unit/`, a handful of Playwright flows in `tests/e2e/`.
- No queue, no auth in dev (persona switcher), no external services by default: fakes write to `outbox`; the intent engine goes live only with `INTENT_ENGINE=live`, and asks are logged to Langfuse only when the three `LANGFUSE_*` are set, as the AppHost does for its local Langfuse (ADR-0010).
- Ids are prefixed text (`ten_`, `sit_`, `mem_`, `sub_`, `chg_`), see `ID_PREFIXES` in `src/db/ids.ts`.

## Code by concept

| Concept | Where | Symbols |
|---|---|---|
| Tenant isolation | `src/db/repositories/scope.ts` | `TenantScope`, `AdminScope`, `guard()`, `impersonate()` |
| Data access | `src/db/repositories/` | `import * as membersRepo from '@/db/repositories/members'`; reports in `src/export/reports.ts` (ADR-0009) |
| Money | `src/domain/money.ts` | `Money`, `Currency`, `Rounding`, `allocate()`, `prorate()` |
| Calendar time | `src/domain/dates.ts` | `PlainDate`, `localDay()`, `addMonths()`, `BillingPeriod` |
| Subscription state | `src/domain/subscriptions.ts` | `effectiveStatus()`, `isBillableIn()`, `canChangePlan()` |
| Freezes, cancellation, dunning | `src/domain/` | `freezes.ts`, `cancellation.ts`, `retry-policy.ts`, `billing.ts` |
| Tenant settings and flags | `src/domain/tenant-settings.ts` | `readSettings()`, `DEFAULT_SETTINGS`, `FEATURE_FLAGS` |
| Session, roles, permissions | `src/lib/session.ts` | `getSession()`, `scopeFor()`, `can()`, `PERMISSIONS` |
| Jobs | `src/jobs/` | `runJob()`, `paymentRunJob`, `accessSyncJob`, `waitlistPromoteJob`; `runAsyncJob()` for `intentLogRetentionJob` and `intentLogEraseTenantJob` (by hand, `--tenant`) |
| Intent box log | `src/domain/intent-log.ts`, `src/integrations/langfuse/` | `maskPersonalData()`, `askTrace()`, `TraceLog`, `traceScore()`, `outcomeScore()`; `recordAsk()`, `sendScore()` in `src/app/(tenant)/app/_intent/log.ts` |
| Integrations and fakes | `src/integrations/` | `createIntegrations()`, `PaymentProvider`, `AccessProvider.normalise` |
| Door adapters | `src/integrations/access/` | `createAccessProviderA()` (ISO + offset), `createAccessProviderB()` (bare wall clock) |
| Seed | `src/db/seed/` | `seedDatabase()`, `anchorsFor()`, `SCALES`; `createRng()`, `unitFor()` in `src/lib/rng.ts` |
| Signal exports and reports | `src/export/` | `exportSignals()`, `tenantHealth()`, `churnWithPaymentLag()`, `intentOutcomesByDay()` (intent box outcome report, `tallyIntentOutcomes()` in `src/domain/intent-outcomes.ts`) |
| Surfaces | `src/app/(tenant)`, `(member)`, `(admin)` | `/app`, `/me`, `/admin`; server actions in `src/app/actions/` |
| Intent catalogue and view map | `src/domain/intent-catalogue/` (one file per intent, signpost and view) | `INTENT_CATALOGUE`, `CATALOGUE_INTENTS`, `SIGNPOSTS`, `SOMETHING_ELSE`, `VIEW_MAP`, `viewById()`, `signpostById()`, `catalogueGaps()`, `chosenSignpost()`, `IntentDescription`, `SignpostEntry`, `ViewEntry` (ADR-0011) |
| Intent box | `src/domain/intents.ts`, `src/app/(tenant)/app/_intent/`, `src/integrations/intent/` | `INTENTS`, `buildQuestions()` (step 1 `buildChooseQuestions()`, step 2 `buildFillQuestions()`, ADR-0011), `askIntents()`, `rankViews()` and `viewLink()` for the view link (cut-off `INTENT_THRESHOLDS.viewLink`), `INTENT_PREVIEWS`, `INTENT_CONFIRMS`, `createFakeIntentEngine()`; route `/app/intent/ask`; usage events: `src/domain/intent-usage.ts`, `recordUsage()`, route `/app/intent/usage` |
| Intent box opt-in and first-use notice | `src/domain/intent-opt-in.ts`, `_intent/opt-in.ts`, `src/app/actions/intent-box.ts` | `INTENT_SUB_PROCESSORS`, `offersIntentBoxSwitch()`, `switchIntentBox()`, `askAfterNotice()`, `usersRepo.acknowledgeIntentNotice()` |
| Live intent engine, breaker, daily cap | `src/integrations/intent/`, `src/domain/intent-limits.ts`, `_intent/ask-cap.ts` | `createLiveIntentEngine()`, `liveIntentKeys()`, `withBreaker()`, `countAsk()`, `JEV_MODEL`, `GRUNDEN_MODEL` |
| Intent eval | `src/domain/intent-evals.ts`, `src/domain/intent-speed-cost.ts`, `src/domain/intent-calibration.ts`, `src/domain/intent-descriptions.ts`, `src/intent-measure/`, `tests/intent-phrases/` | `scoreAnswer()`, `barByLanguage()`, `INTENT_BAR`, `speedAndCost()`, `INTENT_MODEL_PRICES`, `calibrationByLanguage()`, `chooseCutOff()`, `recommendCutOff()` (the cut-offs to set), `descriptionProblems()`, `confusedPairs()`, `runMeasurement()`, `MeasureLog`, `measuredAsk()`; phrase set `phrases.json`, committed results in `results/` |
| Weekly reading of traces | `src/domain/intent-reading.ts`, `src/intent-reading/`, `src/integrations/langfuse/reading.ts` | `MISTAKE_LABELS`, `readingWeek()`, `readingSample()`, `splitFor()`, `weeklyNote()`, `setUpReading()`, `fillReadingQueue()`, `draftsFromLangfuse()`, `addDrafts()`; client `createIntegrations().reading`; `npm run intent:reading` |
| Timezones | `src/domain/dates.ts` | `TIMEZONES`; `timezoneForCountry()` in `src/jobs/runner.ts` |
| Acceptance specs and PR evidence | `specs/`, `tests/e2e/<feature>/`, `.github/scripts/` | `recordEvidence`, `@acceptance`, `// spec:` header, `parseGherkin()`, `resolveSpecs()` |

## Commands

`package.json` is the source of truth. The flags worth knowing:

```bash
npm run db:reset -- --scale small          # drop, migrate, seed in ~1.5 s (full: 15 s, 470 MB)
npm run db:reset -- --today 2026-11-12 --seed my-experiment   # same story shifted; deterministic
npm run dev                                # http://localhost:3000, persona switcher in the header
npm run lint && npm run typecheck && npm test                 # what CI runs, with TZ=UTC
npm run test:e2e                           # needs a seeded db; starts the dev server itself
npm run aspire:start                       # the site under Aspire on :3000, local Langfuse on :3300; /start-site also lists every link
npm run tailnet                            # publish the site, Langfuse and the dashboard over HTTPS on this machine's Tailscale name (`-- off` stops)
INTENT_ENGINE=live npm run aspire:start    # live intent engine; asks for the two keys as secret parameters (ADR-0010)
INTENT_ENGINE=live npm run intent:measure  # the phrase set against the live models, your own keys; in CI only the weekly scheduled run (`.github/workflows/intent-measurement.yml`, ADR-0010)
npm run intent:measure -- --fake           # the same runner against the deterministic fake: no keys, nothing sent; writes to data/intent-measure-fake/
npm run intent:measure -- --fake --langfuse   # the fake's run logged to Langfuse as a dataset run (the evals demo)
npm run intent:traffic                     # simulated staff ask through the local site, so Langfuse gets traces and outcome scores
INTENT_ENGINE=live npm run intent:measure -- --candidate decide=jev-1.15.0   # a candidate version (or read=) for this run only, beside the last pinned measurement; the intent box never uses it
npm run intent:reading -- queue            # the weekly reading of intent box traces (setup, queue, note, drafts, add); needs the LANGFUSE_* settings, see its runbook
npm run langfuse -- api traces list --limit 10   # the local Langfuse (:3300) from the AppHost; also the `langfuse` MCP server and skill
npm run jobs:payment-run -- --now 2026-09-25 --tenant ten_000000b --dry-run
npm run export:signals -- --since 2026-01-01 --out ../beefcake-product/signals/platform/
npm run report:intent-outcomes -- --since 2026-11-01 --tenant 'Puls Träning'   # intent cards confirmed, corrected, dismissed per day; every tenant without --tenant
npm run db:studio                          # browse data/beefcake.db ($BEEFCAKE_DB to relocate)
```

Start with tenant Puls Träning for ordinary work, Nordic Fitness Group for volume.

## Workflows

### Gitflow

- Start ordinary work from `origin/develop`; target PRs at `develop`.
- Use `feature/<topic>`. Start `release/<version>` from `develop` and
  `hotfix/<version>` from `main`.
- If a tool requires a branch namespace, use `<tool>/feature/<topic>`,
  `<tool>/release/<version>` or `<tool>/hotfix/<version>` with the same flow.
- Use merge commits. Return releases and hotfixes to `develop`; also return
  hotfixes to an active release branch. Tag releases on `main` as `vX.Y.Z`.
- Follow `docs/gitflow.md`. Never push ordinary work directly to `main` or
  `develop`.

### Change domain behaviour

1. Read the glossary section and the ADR for the area. Use the glossary's words in code, tests and commits.
2. Put the logic in `src/domain/` as a pure function. Pass the instant and the site timezone in; the module never touches the clock or the database.
3. Add a test in `tests/unit/` named as a sentence about behaviour. Where dates are involved, cover a month end and a leap year.
4. Persist through a repository function that takes `TenantScope` first and returns rows through `guard()`.
5. Expose it via a server action in `src/app/actions/` and the page. Settings come from `readSettings()`.
6. New seed data: draw from `createRng()` and `unitFor()`, then add an invariant to `tests/unit/seed.test.ts`.
7. Done when lint, typecheck and unit tests pass and `npm run db:reset -- --scale small` still builds.

### Change the schema

1. Edit `src/db/schema.ts`. Every tenant-scoped table carries `tenant_id`; instants end `_at`, plain dates `_on`; an amount is minor units plus a `currency` column.
2. Add a new numbered SQL file under `src/db/migrations/` with a journal entry. A migration that has run anywhere stays as it is.
3. Update the seed writers in `src/db/seed/` and the repository for the table.
4. Done when `npm run db:reset` at full scale, `npm run build` and the seed suite pass. CI rebuilds the full database on every change.

### Reproduce a job or date bug

1. `npm run db:reset -- --today <day>` so the story surrounds the day in question. The default seeded day is `PINNED_TODAY`.
2. Run the job with `--now <instant or day> --tenant <id> --dry-run`. Jobs read `now` from the context, never the clock, so any date is replayable.
3. Inspect `job_runs` and `outbox` for what the job did and what it would have sent.
4. Read the matching runbook in `docs/runbooks/` before changing anything.
5. Fix in `src/domain/` with a unit test at the boundary, then re-run the same command. Identical seed and today give an identical database, so the diff is the fix.

### Read the logs after a test run

Every e2e run, and every manual check of a change in the browser, ends with
reading what the server did, not only the test verdict.

1. Read Playwright's output: the list reporter, then `test-results/` (error context, trace, video) for each failure.
2. An e2e run starts its own server on :3100 and never reuses one (`playwright.config.ts`), so the server side of the run is in `data/e2e-dev.log`, rewritten on each run. `npm run dev` on its own logs to `data/dev.log`. An error or a 4xx/5xx there that no test asserted on gets reported too.
3. A manual check against the site under Aspire (`npm run aspire:start`, :3000) is in Aspire: `aspire logs web --search <text>` (console), `aspire otel logs web` and `aspire otel traces web` (spans with status).
4. CI has no AppHost: Playwright's output, plus the dev log the job prints when Playwright fails.

### Query the local Langfuse

The `langfuse` skill is vendored unchanged and assumes Langfuse Cloud (v4). The AppHost runs self-hosted v3 on :3300, so here:

1. Run every CLI call the skill shows as `npx @langfuse/cli ...` through `npm run langfuse -- ...`: it carries the local keys and `--api-version auto`. The shell has no `LANGFUSE_*` of its own.
2. Query with the v3 resources: `traces list|get`, `observations list|get`, `scores list`. The skill's advice to prefer `observations` v2 and `metrics` v2 over `traces` does not hold here: both v2 APIs need v4 and answer 404.
3. The `langfuse` MCP server reaches the same instance while the AppHost runs.

### Product ticket to implementation tickets

Run `git fetch origin` first, then read the glossary and ADRs from `origin/develop` and write doc changes in a worktree from it: the shared checkout may be on an older branch, and an unfetched `origin/develop` may be stale.

1. `/grill-with-docs <BCPRO-id>`: settle the design; the glossary and ADRs are updated as terms land.
2. `/to-spec`: publish the BCPLA Spec, its first line linking the BCPRO ticket.
3. `/spec-to-scenarios <spec-id>`: add the criteria and the Gherkin to the Spec.
4. `/to-tickets <spec-id>`: the implementation tickets, as vertical slices with blocking edges. Never create them by hand. A ticket that makes no acceptance scenario pass says `Covers: none`; one with no `Covers:` line claims every scenario.
5. The Playwright planner runs once the feature's screens exist, not before.

The skills that start each step are user-invoked: an agent finishing one step names the next and stops.

Implementing a screen from a Figma URL follows `docs/agents/design-system.md`.

## Docs

- `docs/agents/rules.md`: shared engineering rules and files requiring discussion.
- `CODING_STANDARDS.md`: coding standards per area, each rule with an example to copy. Why each rule exists is in `docs/coding-standards/decisions.md`; open questions and scan sessions live beside it. Its [AI features](CODING_STANDARDS.md#ai-features) section is the standard for any feature that asks an outside model.
- `docs/gitflow.md`: branches, pull requests, releases, hotfixes and CI.
- `docs/domain-glossary.md`: canonical vocabulary with edge cases; the three layers, segments, plans, money, classes, access, signals. No root `GLOSSARY.md`.
- `docs/adr/0001-tenant-id-on-every-table.md`: isolation via `tenant_id` everywhere plus a repository layer.
- `docs/adr/0002-money-as-minor-units.md`: integer minor units with explicit currency and rounding.
- `docs/adr/0003-tenant-settings-as-kv.md`: one key-value table, defaults in one module.
- `docs/adr/0004-no-outbound-refunds.md`: downgrades produce credit rather than refunds.
- `docs/adr/0005-plain-dates-for-calendar-logic.md`: `PlainDate` for calendars, instants for events.
- `docs/adr/0006-job-runner-without-a-queue.md`: jobs are idempotent scripts a scheduler runs.
- `docs/adr/0007-sqlite-for-now.md`: one SQLite file, and the conditions for leaving it.
- `docs/adr/0008-three-surfaces-one-application.md`: tenant, member and admin in one Next.js app.
- `docs/adr/0009-report-queries-in-export.md`: cross-entity report queries live in `src/export/reports.ts`.
- `docs/adr/0010-intent-engine-is-the-first-live-service.md`: the intent engine's live clients, its fake, route handlers and the breaker.
- `docs/adr/0011-intent-catalogue-of-names-and-descriptions.md`: intents, signposts and views by name and description; asking in two steps.
- `docs/research/intent-no-match.md`: research behind ADR-0011: no match, descriptions, the view map, tuning from measurements.
- `docs/runbooks/payment-run-failed.md`: 07:00 and the run has not finished, or a double charge.
- `docs/runbooks/access-sync-stuck.md`: a door on a stale allow-list, or the sync-lag alert.
- `docs/runbooks/tenant-onboarding.md`: signed contract to a gym that charges and opens its door.
- `docs/runbooks/intent-measurement-alert.md`: the weekly intent measurement opened or updated its issue.
- `docs/runbooks/intent-box-weekly-reading.md`: the CSM's weekly reading of intent box traces, and real use into the phrase set within 30 days.
- `docs/runbooks/intent-evals-demo.md`: the eval loop end to end on one machine, with the fake engine and the local Langfuse.
- `docs/agents/domain.md`: how skills consume the glossary and ADRs.
- `docs/agents/skills.md`: skills live in `.agents/skills/`; `.claude/skills/` is a generated mirror.
- `docs/agents/issue-tracker.md`: Linear via MCP; team `BCPLA`, product tickets in `BCPRO` read-only.
- `docs/agents/triage-labels.md`: the five triage roles mapped to label strings.
- `docs/agents/design-system.md`: implementing from Figma with `tokens/figma-map.json`.
- `docs/testing/pr-evidence.md`: the BCPLA Spec issue holds the Gherkin, `specs/` the Playwright plans; agents and PR evidence.
- `docs/test-tags.md`: the one list of test tags (ticket, area, type, run).
- `docs/figma-design-system-plan.md`: the three Figma files and the plan for the library.
- `docs/figma-design-system-step3.md`: the token decisions handed into the codebase.

## Agent skills

### Where skills live

Edit skills only under `.agents/skills/`; `.claude/skills/` is generated by `npm run skills:sync`. See `docs/agents/skills.md`.

### Issue tracker

Linear via MCP: team `BCPLA`, with Product Tickets in `BCPRO` (read-only). See `docs/agents/issue-tracker.md`.

### Triage labels

The five default labels, in a Linear `triage` label group. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `docs/domain-glossary.md` and `docs/adr/`. See `docs/agents/domain.md`.
