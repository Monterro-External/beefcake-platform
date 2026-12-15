---
name: verify-beefcake
description: Prove a change works in the real Beefcake web app under Aspire (:3000). Use it to drive the tenant (/app), member (/me) or admin (/admin) surfaces in a browser as a persona, and to capture screenshots, a trace and the stored rows as evidence. Use it after a change and before a PR, or when asked to verify, demo or reproduce something in the running site.
---

# Verify Beefcake

One Next.js app with three surfaces, run by the Aspire AppHost
(`aspire-apphost/apphost.mts`) on `http://localhost:3000` from one SQLite file,
`data/beefcake.db`. Langfuse on :3300 comes up with it. You drive the app with
Playwright, using the repo's own e2e helpers, and read side effects straight
from the database. There is no login: a persona is the cookie
`beefcake_dev_persona=<users.id>`, which `signIn()` sets.

The features you can drive, with their recipes, are in `features/README.md`.
Read it before you drive anything.

## Isolation

You can run only one instance per checkout. :3000 is fixed in the AppHost and
the database is a single file. Never start a second AppHost and never point the
journeys at another port. The e2e suite (`npm run test:e2e`) uses its own server
on :3100. Run it before or after a verification run, never during one, because
both write to the same database.

## Launch

```bash
node .agents/skills/verify-beefcake/scripts/launch.mjs          # keep the current data
node .agents/skills/verify-beefcake/scripts/launch.mjs --reset  # reseed (small) first
```

What launch does:
- **Dependencies.** It runs `npm ci` if they are missing.
- **The AppHost.** If none is running, launch backs up `data/beefcake.db` to
  `data/verify/.backup/` with SQLite's backup API (consistent in WAL mode), seeds the database if it is missing (or if you passed
  `--reset`), waits for :3000 to be free and runs `aspire start`. If one is
  already running, launch reuses it and does not stop it later. `--reset` is
  then refused.
- **Readiness.** It waits for `aspire wait web` (up to 600 s on the first start,
  which pulls the Langfuse images). Ready means usable, not just a process
  answering: `GET /app` with the Puls Träning owner's cookie must render
  `· Owner` in the banner. The first request compiles the route.
- **The run.** It opens a verification run in `data/verify/.state.json` and
  creates the evidence directory `data/verify/<run-id>/`.

Launch writes the run's state before its first side effect, so a launch that
fails half-way is undone by cleanup. Launch prints `Ready. Run <id>` and the
evidence path. A second launch while a run is open prints that run and changes
nothing. After a failed launch it refuses until cleanup has run.

The port lives in `site.json`, the one source for the scripts and the
Playwright config. It must match the `web` endpoint in the AppHost.

If an instance is already running and this session did not start it, it may
be the user's. The journeys write freezes, bookings and settings into its
database, so ask the user before you drive it.

## Doctor

```bash
node .agents/skills/verify-beefcake/scripts/doctor.mjs
```

Doctor is read-only. Exit 0 means the instance is worth driving. It checks that:
- this checkout's AppHost is running
- `web` is Running and Healthy, with its work directory in this checkout
- the process listening on :3000 descends from `web`'s process (this catches a
  dev server orphaned by an earlier AppHost)
- the database is seeded
- `/app` renders the owner

It also prints the branch, HEAD, whether the tree is dirty, the intent engine
(`fake` by default) and the open run. Run doctor first whenever anything looks
off.

## Drive

Write the journey as a Playwright test named `journeys/<feature>.verify.ts` and
run it:

```bash
npx playwright test --config .agents/skills/verify-beefcake/playwright.verify.config.ts [journeys/<file>]
```

The config:
- sets `baseURL` to `http://127.0.0.1:3000`, with no web server of its own
- runs one worker
- turns on trace and screenshots, and writes every artifact into the run's
  evidence directory

It refuses to load without an open run.

Import the helpers from `../../../../tests/e2e/helpers`:
- `personaFor(role, tenantName)` and `signIn(context, userId)` become a persona
- `withDb(db => …)` gives read-only access to the database for side effects
- `seededToday()`, `cleanMember(tenantId)`, `memberLogin(tenantName)` and
  `classFor(memberId, 'room' | 'full')` look up seed data
- `expectMessage(page, /…/)` waits for a message on the page

`journeys/` holds one journey per mapped feature, each run end to end. Run
them all as a baseline, or name one. Copy their shape for a new one. The surface helpers for each feature (the intent
box, dunning) live in `tests/e2e/<feature>/<feature>.ts`. Reuse them rather
than writing new selectors.

Handles:
- Prefer roles and accessible names, which is what the e2e suite uses:
  `getByRole('banner')` holds `<name> · <Role>`, and `getByLabel('Acting as')`
  is the persona switcher.
- For a row, use a data attribute such as `tr[data-class-id=…]`.
- Never rely on coordinates, and never hardcode ids, because the seed decides
  them.

Two things to keep in mind while driving:
- **The clock is fake.** The seeded day is `seed_meta.today` (2026-08-26 by
  default). Dates in the UI and in rows follow it, not the real clock.
- **Server logs.** Read them after every drive:
  `aspire logs web --apphost aspire-apphost/apphost.mts`. Also use
  `aspire otel traces web` for spans with status. Report any 4xx, 5xx or error
  that no assertion covered.

## Evidence

Each run writes `data/verify/<run-id>/`, which git ignores:
- `run.json`: the branch, HEAD, whether the run started the instance, and the
  start time
- `drive-<time>/`: one folder per Playwright invocation, so a second drive in
  the same run keeps the first one's evidence. Each holds:
  - `report.json`: Playwright's result, including any attachments, such as
    the rows read from the database
  - `artifacts/<test>/`: the screenshots you take, `trace.zip` (open it with
    `npx playwright show-trace`) and the final screenshot

Proof standards:
- **Use the real path.** Go through the user's own path (pages, buttons, the
  intent box). Never call server actions directly, never use test-only routes,
  and never write to the database to make a step pass. Arranging preconditions
  is the exception: say so when you do it.
- **Capture the action and the result.** Take a screenshot before the action,
  after it and after a reload.
- **Check the side effect.** Read the stored rows with `withDb` and attach them.
  A message on screen alone is not proof.
- **Use the fake intent engine** (`INTENT_ENGINE=fake`). It is the production
  boundary's own fake, and nothing leaves the machine. Use the live engine
  (`INTENT_ENGINE=live npm run aspire:start`) only when the user asks: it sends
  text to TypeSafe and Grunden.
- **Report what you skipped.** Name every feature or entry point you did not
  drive, and why. Never report one path as verified through another.

## Cleanup

```bash
node .agents/skills/verify-beefcake/scripts/cleanup.mjs
```

Cleanup also undoes a launch that failed half-way. If the run started the
AppHost, cleanup:
1. runs `aspire stop`
2. waits until nothing holds `data/beefcake.db` (the dev server outlives the
   stop by a few seconds)
3. restores the launch backup

If the run reused an AppHost, cleanup leaves it running and says that the
changes stay in the database. Either way it closes the run and keeps
`data/verify/<run-id>/`.

Never kill processes by name. If :3000 is held by something this run did not
start, report the pid instead of killing it.

Run cleanup after every failed attempt too.

## Helpers

All scripts live in `scripts/` and run from any directory with
`node .agents/skills/verify-beefcake/scripts/<name>.mjs`:
- `launch.mjs [--reset]`
- `doctor.mjs`
- `cleanup.mjs`
- `lib.mjs` holds the paths, Aspire queries and the owner check they share.

Keep the map current with `/pstack:maintain-verification-skill` as features
change.
