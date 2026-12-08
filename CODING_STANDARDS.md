# Coding standards

How code is written here, by area. Read the section for the area you are about
to change; code review checks changes against this file. Each rule names an
example to copy.

The rules that have caused incidents (tenant isolation, money, dates, the seed)
are in `docs/agents/rules.md` and are not repeated here. Mechanical rules are
lint rules in `eslint.config.mjs`; this file holds the judgement calls. Why each
rule exists, and what was rejected, is in `docs/coding-standards/decisions.md`.

## Server actions

Scope: `src/app/actions/`.

- Take typed positional arguments and return `Promise<ActionResult>`
  (`{ ok, message }`). Example: `src/app/actions/settings.ts`.
- Return `{ ok: false, message }` for anything a user can cause: bad input, a
  missing permission, a disabled feature. Throw only for a state that means a
  bug. No caller catches and there is no error boundary, so a throw never
  reaches the user.
- Check a `PERMISSIONS` key in every action, member self-service (`self.book`,
  `self.subscription`) and staff-only actions included. Example:
  `src/app/actions/settings.ts`.
- Validate every input at runtime at the top of the action.
- Write the message as a full sentence that states the consequence: "Frozen
  from 1 March to 31 March. Back on 1 April."
- After a write, call `revalidatePath(<surface>, 'layout')`.
- Call an action from the client with `useTransition` and local state, and show
  the result in a `Callout`. Example: `src/app/(tenant)/app/members/new/form.tsx`.
- Orchestrate in the action or the job; there is no service layer. Pass
  dependencies on context objects (`JobContext`, `TenantScope`), not a container.

## Pages and route handlers

Scope: `page.tsx`, `layout.tsx` and `route.ts` under `src/app/`.

- Read through repositories, or `src/export/reports.ts` for a report. Server
  actions are for writes.
- Get the scope with `tenantScopeFor(await getSession())`.
- Authorise a route handler with `can(session, '<key>')` on a `PERMISSIONS` key
  and answer 403 when it is false, as an action checks one with
  `requirePermission`. A role check instead is a second list of who may do what.
  Example: `can(session, …)` in `src/app/(tenant)/app/page.tsx`.
- Narrow Beefcake staff to one tenant with `impersonate(admin, tenantId)`, so the
  scope keeps the staff actor. Example: `src/lib/session.ts`. A batch CLI with no
  person behind it (the signal export) builds
  `tenantScope(id, { db, actorRole: 'system' })`, like a job.
- Show money and dates through `src/lib/format`, passing `tenant.locale`.
- Write in a route handler only where a server action cannot be called. The one
  case is the intent box's usage events (`src/app/(tenant)/app/intent/usage/route.ts`):
  a beacon sent while staff leave the page cannot call a server action (ADR-0010).
- Return route-handler errors as `NextResponse.json({ error, hint? }, { status })`
  and send files with `cache-control: no-store`. Example:
  `src/app/(tenant)/app/reports/export/[report]/route.ts`.

### Screens

Pages and the components they render.

- When a list gains search or filters, narrow the list only. Every other figure
  on the page that read the same rows (tiles, callouts, the "In dunning" total)
  keeps its unfiltered meaning unless the Spec says otherwise.
- Key a rendered row by its own id, never by display fields such as member and
  timestamp, which can repeat.

## Data access and reports

Scope: `src/db/repositories/` and `src/export/`. Tenant isolation itself is in
`docs/agents/rules.md` and ADR-0001.

### Repositories

- Import as `import * as membersRepo from '@/db/repositories/members'`. Named
  imports from `observability` are fine.
- Write each function synchronous: `TenantScope` first, optional filter last, a
  default limit. Example: `src/db/repositories/members.ts`.
- Give a cross-tenant function an `AdminScope` and an `all*` name. Example:
  `allRunSummaries` in `src/db/repositories/payments.ts`.
- Map rows to domain types inside the repository (`toRecord` in
  `subscriptions.ts`). Cast `as PlainDate` only here, for a column the schema
  constrains.
- Build queries with Drizzle; raw SQL lives only in the seed writer.
- Return amounts as `amountMinor` plus `currency`. `Money` is built in the domain
  and in `src/lib/format`.
- Leave transactions to the caller, who writes events and outbox after the
  transaction. Example: `src/jobs/waitlist-promote.ts`.

### Reports

- Put a cross-entity report query in `src/export/reports.ts`: `TenantScope` first,
  every table in the query filtered on the tenant (joined ones included), full
  rows through `guard()`. A per-entity read stays in its repository. See ADR-0009.

### Queries

- Escape a search term from the address or a form for `\`, `%` and `_`, and
  compare with `escape '\'`; otherwise `?q=_` matches every row. Reuse
  `memberSearchCondition()` in `src/db/repositories/members.ts` for member
  searches.
- Build a list and its count ("12 matching charges") from the same conditions
  or subquery, so they never disagree.
- Make a paged or capped order total: add the row id after the sort column, or
  rows with equal timestamps swap between pages and reloads.

## Domain

Scope: `src/domain/`. Purity (no database, no clock) is in `docs/agents/rules.md`.

- Return a discriminated union on `ok` from a yes/no decision with reasons.
  Example: `src/domain/freezes.ts`. A domain word may be the discriminant where
  it carries meaning (`result: 'granted' | 'denied'` in `access-rules.ts`).
- Throw a built-in `TypeError` or `RangeError` for a bad argument, and a named
  `Error` subclass for anything a caller is expected to catch. Example:
  `CurrencyMismatchError` in `src/domain/money.ts`.
- Declare each value list once, here, as an `as const` array or a string-literal
  union; `src/db/schema.ts` imports it for its enum. Example: `CURRENCIES` in
  `src/domain/money.ts`. Lint rejects `enum`.
- Describe object shapes with an `interface` of `readonly` fields.
- Export named `function` declarations; default exports only where Next requires
  them.

## Time, ids and data

Scope: all of `src/`. The two kinds of time are in `docs/agents/rules.md` and
ADR-0005.

- Keep code below server actions synchronous.
- Take request time in actions and pages from `clock()` in `src/lib/clock.ts`;
  the CLIs and the job runner take their default `now` from it too. A job reads
  `now` from its context, so `--now` replays; a domain function takes the instant
  as an argument. `job_runs.finished_at` alone records the real wall clock.
- Write an instant with `.toISOString()`. Parse with `fromIso()` any string that
  did not come from one of our own `_at` columns.
- Check a plain date from a user, a URL or a file with `assertPlainDate()`.
- Make ids with `newId(kind)`, or `sequentialId(kind, n)` in the seed.
- Name TypeScript fields in camelCase; event and outbox payloads, error context
  and CSV headers in snake_case, because they are exported contracts.
- Record a failure with `recordError()`. CLIs write to stdout and stderr; lint
  rejects `console` in `src`.
- Get integrations from `createIntegrations()`.
- Get the database path from `databasePath()`. `tests/e2e` and root config files
  spell out `BEEFCAKE_DB`, because e2e imports nothing from `src`.

## Unit tests

Scope: `tests/unit/`. Naming tests as sentences about behaviour, and covering a
month end and a leap year, are in `AGENTS.md`.

- Get a database from `createTestDb()` in `tests/helpers/test-db.ts`. Until it
  takes a seed, a seeded test may set one up by hand as `tests/unit/jobs.test.ts`
  does.
- Title each `it` as a predicate that completes its `describe`:
  `describe('effective status')`, `it('is pending before the start date')`.
- Build inputs with a local `over: Partial<T>` builder in the test file. Example:
  `tests/unit/subscriptions.test.ts`.
- Pass time in, and test integrations through their fakes. Example:
  `tests/unit/jobs.test.ts`.

## E2E tests

Scope: `tests/e2e/`. Spec headers, tags and recorded evidence are in
`docs/testing/pr-evidence.md` and `docs/test-tags.md`.

- Use the acceptance template (`calendar-file/`, `class-fill/`) for a test tied
  to a BCPLA Spec, and the planner layout (`site-smoke/`) for a plan-driven test
  with no ticket. Both import `expect` from `../evidence`. The flat files in the
  root predate both and are not templates.
- Give a test that needs a precise state a fixture that inserts its own rows and
  removes them. Example: `tests/e2e/class-fill/hornstull.ts`. A read-only check
  may find rows in the seed. Create rows through the UI only when creating them is
  the test, and remove them afterwards.
- Locate form fields with `getByLabel`; use `data-*` attributes only to target a
  table row.
- Pass `exact: true` to a link or button lookup whose name can be a substring of
  another: `getByRole('link', { name: 'Payments' })` also matches "See all on
  Payments" and "All payments".
- Sign in with `signIn` and a persona cookie; drive the switcher only when it is
  under test.
- Test as a black box: through the browser and SQL, importing nothing from `src`.

## AI features

Scope: any feature that asks an outside model, from its first pull request. The
intent box is the example for every rule (ADR-0010). Its words (phrase, phrase
kind, phrase set, measurement, must-pass phrase, candidate version, outcome) are
in `docs/domain-glossary.md` under "Measuring the intent engine"; a new feature
uses the same words for its own tasks.

- Keep a phrase set in the repo as plain data: every phrase kind for every task
  in every language, each phrase with its expected answer. Holding back counts as
  much as acting: phrases whose right answer is no action (not allowed, no
  intent, off-topic, nonsense) are in it from the start. A copy in Langfuse is a
  copy. Example: `tests/intent-phrases/phrases.json`, scored by `scoreAnswer()`
  in `src/domain/intent-evals.ts`.
- Mark must-pass phrases: the ones whose mistake is costly. A must-pass phrase
  wrong in any run fails the measurement, whatever the average. Every phrase
  whose right answer is holding back is one, and so is a costly mistake taken
  from real use. Example: the must-pass flag on each phrase in
  `tests/intent-phrases/phrases.json` (BCPLA-102).
- Quote a measurement in the pull request that changes a pinned model version,
  a model's wording, a cut-off or the catalogue of tasks. Commit the result and
  its summary beside the phrase set, run each phrase several times, and change
  one of the four per pull request. Example: `npm run intent:measure`
  (`runMeasurement()` in `src/intent-measure/run.ts`, `INTENT_BAR.runs` in
  `src/domain/intent-evals.ts`), quoted from
  `tests/intent-phrases/results/2026-12-01-summary.md`.
- Pin each model version as a constant in code with no environment override,
  so switching is a pull request with a measurement. Measure a candidate version
  beside the pinned one before switching; the feature itself only ever calls the
  pinned one. Example: `JEV_MODEL` and `GRUNDEN_MODEL` in
  `src/integrations/intent/live-engine.ts`, and
  `npm run intent:measure -- --candidate decide=<version>` (or `read=`), which
  asks `createCandidateIntentEngine()` for that run only and sets the result
  beside the latest measurement of the pinned versions.
- Settle recording before launch: what is masked before it leaves, how many days
  a trace is kept, the job that deletes it, and how one tenant's traces are
  erased. Example: `maskPersonalData()` and `TRACE_RETENTION_DAYS` in
  `src/domain/intent-log.ts`, `intentLogRetentionJob` and
  `intentLogEraseTenantJob` in `src/jobs/`.
- Name an owner and a weekly reading in the Spec before launch: the product
  owner decides the bar and what blocks a change, a subject expert (the pilot's
  CSM) reads a sample of traces every week, and an engineer automates the rest.
  Example: the roles and the rhythm in BCPLA-101 (100 traces in the first week,
  20 a week after), run by `docs/runbooks/intent-box-weekly-reading.md`.
- Turn mistakes from real use into phrases while their traces still exist:
  masks replaced by seed values, the trace's date as the source. Once every
  language passes everything, add harder phrases. Example: the last paragraph of
  ADR-0010; the reading routine in
  `docs/runbooks/intent-box-weekly-reading.md` (`npm run intent:reading`).
- Write every description in the intent catalogue (intents, signposts,
  Something else, views) to one template of three to five sentences (ADR-0011):
  the task in the glossary's words; `Staff may write:` with the words staff
  type for it in each of the five languages, each found in a tuning phrase for
  that entry and language, never one only held out; and, only when the last
  measurement's confused pairs show this entry's asks taken for another,
  `Not this task:` naming that entry (`<name> or <name>` for two). A view
  phrase counts for Something else in the intent question, and for its own
  view in the view map (`viewOfPhrase()`). Change descriptions
  and cut-offs in separate pull requests. Example:
  `src/domain/intent-catalogue/intents/show-subscription.ts`, checked by
  `descriptionProblems()` in `src/domain/intent-descriptions.ts`; the pairs
  are under "Confused pairs" in the measurement summary (`confusedPairs()`).

  ```ts
  description:
    'Staff want to see, show or look at a member’s subscription: its plan, price, binding period, access card and status. ' +
    'Showing or looking at a subscription is this task, not cancelling it. ' +
    'Staff may write: sv "visa", "medlemskap"; no "vis", "medlemskapet"; fi "näytä", "jäsenyys"; da "vis", "medlemskab"; en "show", "subscription". ' +
    'Not this task: Give notice on a subscription.',
  ```
