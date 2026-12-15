# Personas and surfaces

The development persona switcher stands in for sign-in. Each surface (`/app`,
`/me` and `/admin`) remembers its own persona, and a surface with no persona
lands on someone who belongs there.

## Sub-features

- `persona-switch` chooses a user in "Acting as".
- `persona-per-surface` keeps a persona chosen on one surface off the others.
- `persona-default` defaults to the first owner on `/app`, the first member on
  `/me` and the first staff user on `/admin`.
- `persona-wrong-surface` shows a callout instead of data when the persona does
  not belong on the surface.

## How to get to it (user POV)

- Use the "Acting as" select in the header on any surface.
- Open `/app`, `/me` or `/admin` with no cookie.

## Driving it with Playwright

Preconditions:

- Doctor exits 0 and a run is open.
- Puls Träning has an owner and members, as in the seed.

Steps:

- **Switch on `/me`.** Run `signIn(context, owner.userId)`, then
  `page.goto('/me')`. `Not signed in as a member` is visible. Then run
  `getByLabel('Acting as').selectOption({ label: '<name> (member)' })`. The
  banner shows `<name> · Member`. The switcher offers one member per tenant,
  the first by name.
- **Per surface.** Run `page.goto('/app')`. The banner still shows
  `<owner> · Owner`. Back on `/me`, the member remains.
- **Defaults.** Run `context.clearCookies()`. Then `/admin` shows the heading
  `Tenants`, `/me` shows a heading matching `/^Hej /`, and `/app` shows a banner
  ending in `· Owner`.
- **Proof.** Take a screenshot of each surface showing its banner. The cookie
  per path can be seen in `context.cookies()`. Attach it.

## Gotchas

- `signIn()` sets the cookie for `127.0.0.1`. Use the config's `baseURL`, not
  `localhost`.
- The persona cookie lasts a year. Clear cookies between journeys that depend
  on defaults.
- A `member` persona on `/app` is not stopped. Some pages, such as Members,
  check no role (see the auth review). Treat what such a persona sees there as
  a finding, not as baseline behaviour.
