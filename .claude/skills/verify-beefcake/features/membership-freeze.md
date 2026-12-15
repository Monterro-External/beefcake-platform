# Freeze a membership

Staff freeze a member's subscription from a chosen date for whole months, see
when the member is back, and can remove the freeze. Removing it keeps the day
already frozen and moves any binding period accordingly.

## Sub-features

- `freeze-member-page` freezes from the Front desk panel on a member's page.
- `freeze-remove` removes the current freeze.
- `freeze-binding` moves `binding_until` out on freeze and back, less one day,
  on removal.
- `freeze-intent-box` freezes from the intent box. See [Intent box](./intent-box.md).

## How to get to it (user POV)

- Go to Members, open a member, and use the Freeze section of the Front desk
  panel (`/app/members/<memberId>`).
- Type "freeze <name> 2 months" in the intent box. This needs the intent box on.

## Driving it with Playwright

Preconditions:

- Doctor exits 0 and a run is open.
- `cleanMember(tenantId)` returns an active member at Puls Träning with a card,
  no notice, no binding and no recent freeze. For `freeze-binding` use
  `boundMember(tenantId)`.

Steps:

- **Become the front desk.** Run
  `signIn(context, personaFor('front_desk', 'Puls Träning').userId)`. The
  banner then reads `… · Front desk`.
- **Open the member.** Run `page.goto('/app/members/' + member.memberId)`. The
  heading is the member's name and the Freezes table is empty.
- **Freeze.** Run `page.getByLabel('From').fill(seededToday())`, then
  `getByRole('button', { name: 'Freeze membership' }).click()`. The message
  `Frozen from <from> to <to>. Back on <day>.` appears, and `freezes` has one
  row with `starts_on` equal to today and `months` equal to 1.
- **Second view.** Run `page.reload()`. The header shows the `Frozen` badge and
  the Freezes table shows the row marked `Now`.
- **Remove.** Run `getByRole('button', { name: 'Remove freeze' }).click()`.
  `Freeze removed` appears and the row becomes `starts_on = ends_on = today`.
- **Proof.** Take the screenshots `1-before`, `2-frozen-message`,
  `3-frozen-after-reload` and `4-removed`, and attach the rows before and after
  as `db-freezes.json`. All of this is in
  `journeys/freeze-membership.verify.ts`.

## Gotchas

- Removing a freeze does not delete the row. A one-day freeze stays, so
  `cleanMember` picks a different member on the next run.
- The message uses ISO dates, while the table and header use sv-SE short dates
  (`26 aug 2026`).
- The door badge reads `Granted (grace period)` right after a freeze. Access
  changes at the nightly sync, not at once.
- The front desk can freeze, but cannot reach Payments.
