# BCPLA-101 brief for the planner

**Spec:** [BCPLA-101 Spec: measuring the intent engine before and after release](https://linear.app/monterro-demo/issue/BCPLA-101) · Product Ticket BCPRO-159 · extends BCPLA-85
**Seed:** `tests/e2e/seed.spec.ts`
**Publication:** the criteria and Gherkin below are saved in BCPLA-101, which wins over this file. CI never reads this file.
**Readiness:** ready for implementation. Not ready for the planner: signposts, view links and "Wrong?" don't exist in the app yet (see 6).

## 1. Story

When staff type something the intent box can't do, they get one link to the right view instead of a wrong intent card, and they can report a wrong intent card or link in one click.

## 2. Acceptance criteria

- **AC1** An ask for a signposted task (Give notice on a subscription, Book a class, Who has not paid) opens no intent card and shows one view link to the signpost's view: Members, Classes or Overview. Members opens searched for the words in the text that name a member, the intent box's member lookup, as Find a member's "Show all in Members" does; with no member named, it opens unsearched.
- **AC2** An on-topic text that fits no intent, signpost or view shows nothing, as off-topic text does.
- **AC3** An on-topic text with no intent card but a matching view shows one view link, "Open " plus the view's name as the nav shows it, where the first intent card would be. Enter opens that view.
- **AC4** A view link is offered only for a view the staff user's role may open, and never for an ask the role is not allowed to do.
- **AC5** When an intent card is shown, no view link is shown.
- **AC6** Every intent card and view link has a "Wrong?" text button at its foot. Pressing it closes the card or link and shows "Thanks, we'll look at it." under the intent box until staff type again.
- **AC7** Asking in two steps changes nothing staff see: an intent card still opens and confirms as in BCPLA-85.

The red-card answers are in the comment on BCPLA-101 dated 1 December 2026.

## 3. Red cards still open

None.

## 4. Scenarios

```gherkin
@BCPLA-101 @intent-box
Feature: Signposts, view links and Wrong? in the intent box

  # Covers: AC1
  @happy @smoke
  Scenario: AS-1 Booking a class offers Classes instead of an intent card
    Given the intent box is on for Puls Träning
    And the intent engine takes "book erik on spinning tomorrow" for the signpost Book a class
    And the front desk at Puls Träning is on the overview
    When the front desk types "book erik on spinning tomorrow" in the intent box
    Then no intent card is shown
    And the intent box offers "Open Classes"

  # Covers: AC1
  @happy
  Scenario: AS-2 Giving notice opens Members searched for the member
    Given the intent box is on for Puls Träning
    And Sara Lind is a member of Puls Träning
    And the intent engine takes "säg upp sara linds medlemskap" for the signpost Give notice on a subscription
    And the front desk at Puls Träning has typed "säg upp sara linds medlemskap" in the intent box
    When the front desk opens "Open Members"
    Then the Members list shows Sara Lind

  # Covers: AC1, AC4
  @edge
  Scenario: AS-3 Front desk asking who has not paid is offered the Overview
    Given the intent box is on for Puls Träning
    And the intent engine takes "vilka har inte betalat" for the signpost Who has not paid
    And the front desk at Puls Träning is on Members
    When the front desk types "vilka har inte betalat" in the intent box
    Then no intent card is shown
    And the intent box offers "Open Overview"

  # Covers: AC3
  @happy @smoke
  Scenario: AS-4 The owner opens Payments from the intent box
    Given the intent box is on for Puls Träning
    And the intent engine takes "visa betalningar" for the view Payments
    And the owner of Puls Träning is on the overview
    When the owner types "visa betalningar" in the intent box and presses Enter
    Then Payments opens

  # Covers: AC4
  @negative
  Scenario: AS-5 Front desk is not offered Payments
    Given the intent box is on for Puls Träning
    And the intent engine takes "visa betalningar" for the view Payments
    And the front desk at Puls Träning is on the overview
    When the front desk types "visa betalningar" in the intent box
    Then no intent card is shown
    And no view link is shown

  # Covers: AC4
  @negative
  Scenario: AS-6 Front desk changing a setting gets neither an intent card nor a link
    Given the intent box is on for Puls Träning
    And the intent engine takes "uppsägningstid 60 dagar" for Change a setting and the view Settings
    And the front desk at Puls Träning is on the overview
    When the front desk types "uppsägningstid 60 dagar" in the intent box
    Then no intent card is shown
    And no view link is shown

  # Covers: AC2
  @negative
  Scenario: AS-7 An on-topic text that fits nothing shows nothing
    Given the intent box is on for Puls Träning
    And the intent engine takes "flytta alla pass till nästa vecka" for Something else and no view
    And the owner of Puls Träning is on the overview
    When the owner types "flytta alla pass till nästa vecka" in the intent box
    Then no intent card is shown
    And no view link is shown

  # Covers: AC5
  @edge
  Scenario: AS-8 An intent card is shown without a view link
    Given the intent box is on for Puls Träning
    And Sara Lind is a member of Puls Träning with an active subscription
    And the intent engine takes "freeze sara lind 2 months injury" for Freeze a subscription and the view Members
    And the front desk at Puls Träning is on the overview
    When the front desk types "freeze sara lind 2 months injury" in the intent box
    Then the Freeze a subscription intent card is shown
    And no view link is shown

  # Covers: AC6
  @happy
  Scenario: AS-9 Front desk reports a wrong intent card
    Given the intent box is on for Puls Träning
    And Sara Lind is a member of Puls Träning with an active subscription
    And the front desk at Puls Träning has the Freeze a subscription intent card open for "freeze sara lind 2 months injury"
    When the front desk presses "Wrong?" on the intent card
    Then the intent card closes
    And the intent box says "Thanks, we'll look at it."

  # Covers: AC6
  @edge
  Scenario: AS-10 Front desk reports a wrong view link
    Given the intent box is on for Puls Träning
    And the front desk at Puls Träning is offered "Open Classes" for "book erik on spinning tomorrow"
    When the front desk presses "Wrong?" on the view link
    Then the view link closes
    And the intent box says "Thanks, we'll look at it."

  # Covers: AC7
  @regression @smoke
  Scenario: AS-11 Front desk still freezes a subscription when fields are asked in a second step
    Given the intent box is on for Puls Träning
    And Sara Lind is a member of Puls Träning with an active subscription and no freezes
    And the front desk at Puls Träning has typed "freeze sara lind 2 months injury" in the intent box
    When the front desk confirms the Freeze a subscription intent card
    Then the intent card says Sara Lind's subscription is frozen for 2 months

  # Covers: AC3
  @error
  Scenario: AS-12 With the intent engine unavailable no view link is offered
    Given the intent box is on for Puls Träning
    And the intent engine is unavailable
    And the owner of Puls Träning is on the overview
    When the owner tries to type "visa betalningar"
    Then the intent box is hidden
    And the nav still shows Payments
```

## 5. Coverage

| Criterion | Browser scenarios | Lower-level obligation |
| -- | -- | -- |
| AC1 | AS-1, AS-2, AS-3 | a signpost ranked first opens no intent card: unit (BCPLA-109) |
| AC2 | AS-7 | Something else ranked first opens none: unit (BCPLA-109) |
| AC3 | AS-4, AS-12 | `rankViews` gives at most one view: unit (BCPLA-112) |
| AC4 | AS-3, AS-5, AS-6 | a role without the view's permission gets none: unit (BCPLA-112) |
| AC5 | AS-8 | an intent card shown means no link: unit (BCPLA-112) |
| AC6 | AS-9, AS-10 | one *reported* score per press, a Langfuse failure still closes the card: unit (BCPLA-116) |
| AC7 | AS-11 | a first pause sends no field questions: unit (BCPLA-110) |

The planner must not test the measurement, its comparison, cost, calibration, held-out phrases, candidate versions, the weekly scheduled run, the outcome report, Langfuse scores or missed asks. Those have no screen and are unit-tested in their tickets.

## 6. Environment

- **App:** `playwright.config.ts` starts its own `npm run dev` on `127.0.0.1:3100`, against a database from `npm run db:reset -- --scale small`. The intent box runs there today. Signposts, the view link and "Wrong?" are **missing**, built by BCPLA-109, BCPLA-112 and BCPLA-116.
- **Accounts:** personas through `openAs(page, context, role, tenantName)` in `tests/e2e/intent-box/intent-box.ts`, with front desk and owner for Puls Träning. Verified.
- **Data:** Sara Lind and the `intent_box` flag come from the intent box's writable fixture (`arrange.flag`, as in BCPLA-85's tests), removed when the test ends. Verified for BCPLA-85.
- **Outside services:** the intent engine is the deterministic fake (ADR-0010). Being told to take a text for a signpost, Something else, a view or no view is **missing**; it comes with BCPLA-109 and BCPLA-112. No test calls TypeSafe, Grunden or Langfuse.
- **Tests:** one per scenario under `tests/e2e/intent-catalogue/`, tagged `@BCPLA-101 @intent-box @acceptance` plus the type tag, and `@smoke` on AS-1, AS-4 and AS-11, titled with the scenario name and id, and recorded with `recordEvidence`.

## 7. Request for the planner (for later)

Blocked until BCPLA-109, BCPLA-112 and BCPLA-116 run locally with the scriptable fake.

```text
Create a test plan for BCPLA-101 from the Gherkin in specs/BCPLA-101-brief.md, using tests/e2e/seed.spec.ts as the seed.
Recheck the Spec on https://linear.app/monterro-demo/issue/BCPLA-101 and refresh the brief if its scenarios changed.
Plan one test per scenario, named with its scenario ID, and use each Given, When and Then line as a test step, word for word.
Keep each scenario's tags so the generated tests carry them, and add @acceptance.
Take expected results from the scenarios, never from what the app does now.
Describe what the user sees (roles, labels, visible text), so the generator can use user-facing locators and web-first assertions.
Write each step so any tester can follow it, and let each test start clean with its own data.
Use the deterministic fake intent engine and its scriptable answers; never call TypeSafe, Grunden or Langfuse.
Put the tests under tests/e2e/intent-catalogue/ and record each with recordEvidence from tests/e2e/evidence.ts.
List any edge case you find that the scenarios do not cover separately, for QA approval.
```
