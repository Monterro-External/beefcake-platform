# Beefcake verification map

This directory is the maintained source for verifying the user-facing behaviour
of Beefcake. Read this index before you drive the app, then use the matching
feature file as the recipe.

## Baseline preconditions

- **The instance.** `launch.mjs` has opened a run and `doctor.mjs` exits 0. Never
  drive an instance the user started without asking them first.
- **The data.** The database is the small seed (`npm run db:reset -- --scale small`,
  or `launch.mjs --reset`). The seeded day is `seed_meta.today` (2026-08-26). The
  default tenant is Puls Träning. Use Nordic Fitness Group for volume.
- **The intent engine** is `fake`, as doctor reports.
- **Personas** come from `personaFor(role, tenant)` and are set with `signIn()`.
  The roles are `owner`, `site_manager`, `front_desk`, `member` (use
  `memberLogin(tenant)` for a member with a member row) and `beefcake_admin`.

## Driving conventions

- Write journeys as `journeys/<feature>.verify.ts` and run them with
  `npx playwright test --config .agents/skills/verify-beefcake/playwright.verify.config.ts`.
- Prefer roles and accessible names, then data attributes. Reuse the surface
  helpers in `tests/e2e/<feature>/<feature>.ts`.
- Look ids up through the helpers. The seed decides them.
- A journey that changes state should leave it as close to how it found it as
  the app allows, for example by removing the freeze it made.

## Proof and skip reporting

- Capture the user action and the resulting state with screenshots before the
  action, after it and after a reload.
- Read the stored rows with `withDb` and attach them to the test. A message on
  screen alone is not proof.
- Read `aspire logs web` after the drive and report any error the journey did
  not assert on.
- Record the feature ID and the entry point you used.
- Report every entry point you did not drive, with the unmet precondition.
  Never report it as verified through a different path.

## Feature entry contract

Each feature file has an H1 and one paragraph, then four H2s in this order:
`Sub-features`, `How to get to it (user POV)`, `Driving it with Playwright` and
`Gotchas`. Keep implementation details out. Name only user paths, handles, the
state required and the observable proof.

## Features

- [Freeze a membership](./membership-freeze.md) covers freezing from the member
  page and removing the freeze. It has been driven end to end:
  `journeys/freeze-membership.verify.ts`.
- [Personas and surfaces](./personas.md) covers the "Acting as" switcher, the
  persona per surface and the default persona.
- [Intent box](./intent-box.md) covers asking, cards, Confirm, turning it on in
  Settings and the first-use notice.
- [Book a class](./class-booking.md) covers a member booking and cancelling,
  and the waitlist.
- [Dunning search](./dunning-search.md) covers "In dunning now" search and
  filters on the overview and on Payments.
