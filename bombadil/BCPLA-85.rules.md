# BCPLA-85 rules for Bombadil

The properties in `BCPLA-85.ts`, each with where it comes from. A rule marked
*derived* is not written in the Spec; it follows from it or from an ADR.

| Property | Rule | Source |
|---|---|---|
| `AC4_atMostThreeCards` | At most three intent cards are shown | AC4 |
| `AC4_noCardTheRoleCannotDo` | Front desk never sees Change a setting | AC4, AS-17 |
| `AC5_atMostThreeChipsPerField` | A field offers at most 3 chips | AC5 |
| `AC5_confirmOnlyWhenComplete` | Confirm is enabled only when no required field is a skeleton, candidates or a suggestion. The fields behind More are the optional ones (Register a new member's Phone, Birth year, Issue an access card): Confirm does not wait for them and leaves an unaccepted suggestion out | AC5, AS-3, AS-5 |
| `AC5_pinnedMemberStays` | A member chosen by hand keeps its value in the next state unless the last action was a click | AC5, AS-6 |
| `AC6_typedDetailsComeFromTheText` | A filled text field the user has not touched holds a value that appears in the typed text, checked while the box is not busy: until the answer to changed text is in, the previous cards stay | AC6 |
| `AC7_refusalHasNoConfirm` | A card that shows a refusal before Confirm has no Confirm; after Confirm a failure is the action's answer (AS-10) | AC7, AC12, AS-2, AS-16 |
| `AC10_findShowsAtMostTen` | Find a member lists at most 10 rows | AC10 |
| `AC13_emptyTextClosesCards` | With the box empty, every card closes within 2 seconds | AC13, AS-7 |
| `AC15_hiddenBelow768` | Below 768 px the box is not visible | AC15, AS-25 |
| `AC15_onlyFirstOpenOnTablet` | From 768 to 1023 px only the first card is open, plus each one whose title row was tapped | AC15, AS-24 |
| `AC16_noOtherTenantsMembersLinked` | No `/app/members/<id>` link on any page is a member of another tenant | AC16, ADR-0001, *derived* |
| `AC16_noOtherTenantsMembersInCards` | A member field never shows a name only another tenant's members have, unless the run confirmed a Register a new member card with that name (kept in `sessionStorage`) | AC16, *derived* |
| `AC21_navAsToday` | The front desk's nav is Overview, Members, Classes, Access | AC21, AS-26 |
| `noBrokenValues` | No `NaN`, `Invalid Date`, `undefined` or `[object Object]` in a page's text | ADR-0002, ADR-0005, *derived* |
| defaults | No uncaught exceptions, unhandled rejections, console errors or HTTP 4xx/5xx | AC14 (no error when the engine is down), *derived* |

## Not checked here, and why

- **AC13 "nothing is saved without Confirm"** and **AC17 events**: in the
  database, which the specification cannot read. A check after the run could
  compare freezes, members and settings against `intent.confirmed` events.
- **AC2, AC3** (switch, notice): setup turns the flag on and acknowledges the
  notice, so the run never sees them.
- **AC7, AC8, AC9, AC12 exact texts** (period, binding date, first charge,
  affected count): example values, covered by the Playwright scenarios.
- **AC14, AC19 outages and the daily cap**: need the fake scripted per run
  (`beefcake_dev_intent_fake` cookie); a later run can set it.
- **AC18, AC20**: Langfuse and the live phrase set, outside the UI.

## Actions

`explore` picks by what is on screen. Weights are relative within each state;
the last three are the same in all of them.

| State | Act on a card | Type a phrase | Edit the text | Wait | Click anything | Resize | Reload |
|---|---|---|---|---|---|---|---|
| Cards up | 80 | | 20 | 10 | 5 | 3 | 2 |
| Box empty | | 80 | | 10 | 5 | 3 | 2 |
| Answer on its way | | | 30 | 40 | 5 | 3 | 2 |

Acting on a card is Confirm, Accept, a chip, Change, More, a link or a select.
Editing appends " 2 months", or presses Backspace, Tab or Enter, or clears the
box. Resizing sets the width to 1280, 800 or 600. There is no Back: from the
first page it would leave the site and the run would never return.

Phrases come from `tests/intent-phrases/phrases.json` and from the tenant's own
members, plus `find` and `show` asks for names that exist only at other tenants.
