# Engineering rules

These rules apply to every contributor and coding assistant. Each rule below
has caused an incident. The stack, commands, code map, workflows and docs index
are in `AGENTS.md`. Read this file before the first change.
Use the words in `docs/domain-glossary.md` in code, commits and support threads.

Weigh an edge case by which layer pays for it: a bug hurts a member, the site
manager hears about it at the desk, the owner calls support, repeated pain
churns the tenant.

## Rules

### Tenant isolation is non-negotiable

One process, one database, 340 operators. A query that forgets `tenant_id` shows
one gym's members to another. That is the one bug we cannot ship. See ADR-0001.

- `tenant_id` is on every tenant-scoped table, even where a join could derive it.
- Every read and write goes through a repository in `src/db/repositories/`.
  Never a raw `db.select()` against a tenant-scoped table outside that directory.
  The one exception by design is a read-only, cross-entity report query in
  `src/export/reports.ts`, which filters every joined table on the tenant
  (ADR-0009). Lint enforces this: outside `src/db/`, a value import from
  `@/db/schema` or `@/db/client` fails `npm run lint`. The files that still
  break the rule are on the allowlist of that rule in `eslint.config.mjs`, each
  with its reason. That list is the only list of exceptions. Do not copy their
  pattern, and add a file to it only with a reviewer's agreement.
- Every repository function takes a `TenantScope` first and filters on it.
- Reads pass their rows through `guard()`, which throws if anything from another
  tenant came back. Keep it. It has caught real mistakes during refactors.
- Cross-tenant reads take an `AdminScope`, a deliberately incompatible type, so
  every one of them is visible in review.

### Money

Integer minor units plus an explicit `Currency`, always together. No bare
`amount` column, no float near an amount. See ADR-0002.

- Mixing currencies throws. It never silently coerces.
- Anything that can produce a fraction takes an explicit rounding mode:
  `half-up` for an invoice line, `half-even` for reconciliation.
- Splitting an amount uses `allocate()`, which preserves the total.
- Display currency comes from the amount, never the reader's locale. A Norwegian
  operator reading a Swedish report sees SEK on the SEK figures.

### Dates

Mixing the two kinds of time is the most common source of off-by-one-day bugs
here. See ADR-0005.

- An **instant** (`Date`, ISO-8601 with `Z`) is something that happened. Columns
  end `_at`. A **plain date** (`PlainDate`, `'YYYY-MM-DD'`) is a day on a
  calendar. Columns end `_on`.
- Instant to calendar day goes through `localDay(at, timezone)` with the *site's*
  timezone. Never the host's: CI runs in UTC, a developer runs in Stockholm, a
  Finnish site is an hour off both.
- Calendar arithmetic uses `src/domain/dates.ts`, never raw `Date`. `addMonths`
  clamps: 31 January plus one month is 28 February, never 3 March.
- Month ends are load-bearing. A freeze from the last day of a month resumes on
  the first day of a month. Test the boundary, in a leap year too.

### Derived state stays derived

`subscriptions.status` is the stored status. Frozen is a fact about the `freezes` table,
ended is a fact about `ends_on` and today. Both are computed in
`src/domain/subscriptions.ts`. Do not add columns for them: that is how a nightly
job and a screen end up disagreeing.

### Tenant settings

All settings live in one key-value table. `src/domain/tenant-settings.ts` is the
only place that knows what a key means, its type and its fallback. Read them with
`readSettings()`. Never read the raw rows and coerce at the call site, and never
duplicate a default: most tenants have no override, so a wrong default is a
fleet-wide incident. See ADR-0003.

### Integrations

`src/integrations/` holds an interface per external system and a deterministic
fake next to it. Fakes write everything they would have sent to `outbox`, which
is what makes "did the job actually notify the member" checkable. The intent
engine is the one exception: its fake keeps its calls in memory, since typed
staff text is not a notification (ADR-0010).

Before adding or changing a call to an outside model, read the AI features
section of `CODING_STANDARDS.md`: it ships with a phrase set and a measurement.

The two door adapters exist because the vendors disagree: `access-provider-a`
sends ISO-8601 with an offset, `access-provider-b` a bare local wall-clock string
with no zone. That is why `normalise()` requires the site timezone. The adapter's
answer is what gets stored, so an adapter bug is a reporting bug.

### The seed

Deterministic: the same `--seed` and `--today` produce an identical database.
Nothing is hardcoded to a date; every date is an offset from `today`. Never use
`Math.random` under `src/db/seed`: use `createRng` from `src/lib/rng.ts`, and
`unitFor` rather than dividing a raw hash, or successive draws keyed on a counter
come out correlated. New seed data gets an invariant in `tests/unit/seed.test.ts`.
Lint enforces this: a `Math.random` call under `src/db/seed` fails `npm run
lint`. It stays allowed outside the seed, for example for runtime ids.

### Pure domain, tested domain

`src/domain/` has no database, no clock, no `new Date()` without an argument.
Pass the instant in. Everything there has tests in `tests/unit/`, named as
sentences about behaviour. Lint enforces this: outside `src/domain/` and
`src/lib/rng.ts`, an import from an app module, plus `drizzle-orm` and
`better-sqlite3` directly, `Date.now()`, and a zero-argument `new Date()` all
fail `npm run lint`. `new Date(x)` and a relative or npm-package import stay
allowed.

## What not to touch without talking to someone

- `src/db/repositories/scope.ts`. The isolation guarantee lives there. Needs a
  code owner's approval (`.github/CODEOWNERS`).
- `src/domain/money.ts`. Every amount in the company goes through it. Needs a
  code owner's approval.
- The defaults in `src/domain/tenant-settings.ts`. A changed default reaches all
  340 tenants at once. Needs a code owner's approval on the whole file.
- `.github/CODEOWNERS` itself. Needs a code owner's approval, so the
  protection above can't be removed in the same pull request that uses the
  gap.
- `src/db/migrations/`. Applied in order, never edited after they have run
  anywhere. Add a new one. Enforced by the migration check, a step of the
  "Lint, typecheck, unit tests" CI job on every pull request
  (`.github/scripts/migration-check.cjs`), not code-owner review; there is no
  override.
