# Intent box

Staff type what they want to do in one box on the tenant surface. Up to three
cards propose actions, such as freeze, end freeze, register, find or change a
setting, with fields filled from the text. Confirm acts on a card. The owner
turns the box on in Settings, and each user acknowledges a first-use notice.

## Sub-features

- `intent-enable` lets the owner turn the box on in Settings and accept the
  sub-processors.
- `intent-notice` shows the first-use notice once per user.
- `intent-ask` turns typed text into up to three cards with filled fields.
- `intent-confirm` acts on a card and shows the result in the card.
- `intent-close` closes every card, without saving, when the text is deleted.
- `intent-narrow` stacks the cards from 768 to 1023 px and hides the box below
  768 px.

## How to get to it (user POV)

- Use the box under the header on any `/app` page. Ctrl+K (⌘K) focuses it.
- To turn it on, go to Settings (`/app/settings`) as the owner and choose
  `Turn on the intent box`.

## Driving it with Playwright

Preconditions:

- Doctor exits 0 and reports `INTENT_ENGINE=fake`.
- The seed turns the box on at Puls Träning. The journey drives
  `intent-enable` at Träningsverket Lund (or Kraft Trening), where it is off,
  and `intent-notice` whenever the notice shows.
- A member with a known name and no freeze. `cleanMember()` gives one.

Steps:

- **Turn it on.** As the owner of a tenant where the box is off, on
  `/app/settings`, run
  `getByRole('button', { name: 'Turn on the intent box', exact: true }).click()`.
  The `Sub-processors` list names TypeSafe and Grunden. Then run
  `getByRole('button', { name: 'Accept and turn on', exact: true }).click()`.
  `The intent box is on.` appears.
- **Notice.** Focus `getByRole('textbox', { name: 'Intent box' })`. The note
  `Before your first use` appears. Choose `I understand`.
- **Ask.** Fill the box with `freeze <member name> 2 months injury`. Wait until
  the `[aria-busy]` wrapper of the box reads `false`. The `Intent cards`
  region holds a group named for the intent, with `Member`, `Length`, `Reason`
  and `Start date` filled.
- **Confirm.** In that card, run
  `getByRole('button', { name: 'Confirm', exact: true }).click()`. The card
  reads `Frozen from <from> to <to>. Back on <day>.` and has no Confirm left.
  `freezes` has the row.
- **Close.** Type a phrase, then clear the box. Every card closes within 2 s,
  no freeze is written, and `intent.dismissed` is recorded.
- **Proof.** Take a screenshot of the card before and after Confirm, attach the
  `freezes` row and the events (`intent.dismissed`, then `intent.confirmed`),
  and take a screenshot of the member page. All of this is in
  `journeys/intent-box.verify.ts`. It lists any step it skipped in
  `skipped.json`.

## Gotchas

- The helpers `intentBox`, `intentCard`, `typeInIntentBox` and
  `expectAnswered` are in `tests/e2e/intent-box/intent-box.ts`. The e2e
  fixture `arrange` writes flags and members straight to the database. That is
  arranging, so say so if you use it.
- The fake engine is deterministic about the phrases in
  `tests/intent-phrases/phrases.json`. Free text outside them may produce no
  card. That is "something else", not a failure.
- `intent-enable` leaves the box on at the tenant it used. Cleanup restores
  that only when the run started the AppHost. On a reused instance, say so in
  the report.
- Closing a card records `intent.dismissed`. Take the event mark before the
  close step, or the count is off by one.
- The front desk never gets a `Change a setting` card. Only the owner does.
- The box asks Langfuse to log every ask. With Langfuse down, asks still work,
  but `aspire logs web` shows the failed export.
- A Confirm that is still in flight when the text is cleared saves without
  showing a card. This is deliberate (PR #58).
