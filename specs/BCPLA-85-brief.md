# BCPLA-85 brief for the planner

**Spec:** [BCPLA-85 Spec: intent box on the tenant surface, first cut](https://linear.app/monterro-demo/issue/BCPLA-85) · Product Ticket BCPRO-159 · map BCPLA-59
**Seed:** `tests/e2e/seed.spec.ts`
**Publication:** the criteria and Gherkin below are saved in BCPLA-85, which wins over this file. CI never reads this file.
**Readiness:** ready for implementation. Not ready for the planner: the intent box screens do not exist yet (see 6).

## 1. Story

Front desk, site managers and owners type the task they want done into an intent box on every tenant page, and an intent card for that task opens while they type, filled in from the text, so they no longer need to know where in the nav each task lives.

## 2. Acceptance criteria

- **AC1** With the tenant's `intent_box` flag on, the intent box is a 48 px row under the nav on every tenant page, and ⌘K or Ctrl+K puts the cursor in it. With the flag off, no box is shown and nothing is sent to a vendor.
- **AC2** Only the owner can turn `intent_box` on, in Settings. The switch names TypeSafe (United States) and Grunden (Sweden) as sub-processors and needs the owner to accept them. The acceptance is recorded as an event. Owners of `key_account` tenants do not see the switch.
- **AC3** Before a staff user's first ask, the box shows a one-time notice that typed text goes to TypeSafe (United States) and Grunden (Sweden). Nothing is sent until the user acknowledges it, and the notice never shows again for that user.
- **AC4** After a 200 ms pause in typing, at most three intent cards open below the box, most probable first and largest, each titled with its area. A card opens only for an intent that clears the appear threshold and when the on-topic check says yes; text about anything else opens no card. A card for an intent the user's role cannot do never opens. Tab accepts the greyed completion and Enter acts on the first card.
- **AC5** Each field shows one of four states: skeleton, candidates (at most 3 chips), suggested (with Accept) or filled. When more than 5 members match the typed name, the member field reads "N members match, type more of the name". A value set by hand stays when more text is typed. Confirm stays disabled until every required field is filled and never accepts a suggestion.
- **AC6** A typed detail (name, email, phone, date) is filled only when the decision model's check reaches 0.85 and the value appears in the text as typed; otherwise it is at most a suggestion.
- **AC7** The Freeze a subscription card has member, start date (default today, site-local), length in whole months and reason. Before Confirm it states the period ("Frozen from *a* to *b*") and the new binding date. A freeze the rules refuse shows the same refusal text as the member page and no Confirm. Confirm freezes exactly as the member page does and shows the result in the card.
- **AC8** The End a freeze card ends the member's current freeze, else the next upcoming one. Before Confirm it states what the member page's freeze removal does: a freeze that has started ends today, an upcoming one is removed, the binding date moves back by the freeze days no longer used, and, if notice has been given, the new end date. It refuses a freeze that has finished or ends today, as the member page does, and ends it on Confirm.
- **AC9** The Register a new member card has name, email, home site and plan, with phone, birth year (prefilled) and issue an access card (Yes by default) behind More. Before Confirm it states the plan, the site, the start (today) and the first charge. Confirm creates the member exactly as the registration page does and links to the new member's page. The registration page's refusals (name under 2 characters, invalid or used email, missing site or plan) show in the card.
- **AC10** The Find a member card shows up to 10 matches for the typed name, email, phone or card id, with the total. Each match opens that member's page, and "Show all in Members" opens the Members list with the same search.
- **AC11** The Show a member's subscription card shows the member's plan, price, binding date, access card and status, as the member page shows them, and "Open member" opens the member's page.
- **AC12** The Change a setting card is offered to the owner only. It shows the setting, the old value and the new value, says it "applies to all *N* active members of *tenant*", says for the notice period that notice already given keeps its dates, refuses a value outside the setting's allowed range, and saves on Confirm.
- **AC13** Deleting text runs the card's stages backwards and closes it. Nothing is saved without Confirm, including when the user leaves the page.
- **AC14** When the intent engine is unavailable, the box is hidden without an error and the nav works as today; the box asks again after 60 seconds. When only the generative model is unavailable, cards still open and typed details are left empty for staff to fill in.
- **AC15** From 768 to 1023 px wide, cards stack in one column with only the first open and the others as a title row that opens on tap. Below 768 px the box is hidden.
- **AC16** At most 5 candidate members are sent to the decision model, each as name, home site name and year joined only. A tenant's asks see only its own members, plans and sites.
- **AC17** Every confirmed card records `intent.confirmed` (intent id, ms from first keystroke to confirm, number of pauses, number of fields corrected by hand) besides the event its server action records; a card closed without Confirm records `intent.dismissed` (intent id, ms shown).
- **AC18** Every ask is logged to Langfuse after the response, with looked-up member names, emails, phone numbers and card ids masked; a Langfuse failure never affects the box. Traces older than 30 days are deleted nightly.
- **AC19** A tenant makes at most 5,000 asks a day. Above that the box is hidden for that tenant until midnight in its timezone and one `errors` row is written. A 429 from the decision model counts toward the breaker (3 failures in a row open it for 60 seconds); a 429 from the generative model only leaves typed details empty.
- **AC20** The live phrase set meets the bar per language over three runs before release: at least 95% right intent first on full phrases, no card for off-topic or nonsense text, at most 2% wrong cards, at least 95% of typed details read right and no value filled that the text lacks.
- **AC21** With the box on, the nav, the member page and Settings work as today.

## 3. Agreed decisions

Clarified on 2026-12-01 by `/spec-to-scenarios`, decided from the map and the docs:

- **Q1 Area tag.** The intent box is a new area, `@intent-box`, added to `docs/test-tags.md`.
- **Q2 A scriptable fake.** For tests, the deterministic fake can be told what to answer for a given text (an intent and field values with their probabilities) and can be made unavailable for either model. The browser scenarios that need a particular sureness say so in their Given.
- **Q3 Key accounts.** In this Spec, owners of `key_account` tenants do not see the `intent_box` switch. Offering it to a key account is a later change (it needs the admin surface, which this Spec leaves out).
- **Q4 After registering.** The card's result links to the new member's page.
- **Q5 Which settings.** Change a setting covers the six numeric settings the Settings page can change today, with the same ranges.

Terms are the glossary's "Intent box" section: intent, intent card, completion, intent engine, decision model, generative model, on-topic check, field state, pinned, consequence.

## 4. Scenarios

```gherkin
@BCPLA-85 @intent-box
Feature: Intent box on the tenant surface

  # Covers: AC4, AC5, AC7, AC17
  @happy @smoke
  Scenario: AS-1 Front desk freezes a subscription from the intent box
    Given the intent box is on for Puls Träning
    And Sara Lind is a member of Puls Träning with an active subscription and no freezes
    And the front desk at Puls Träning is on the overview
    When the front desk types "freeze sara lind 2 months injury" in the intent box
    Then the first intent card is "Freeze a subscription" under Members
    And the card shows Sara Lind, 2 months and Injury
    And the card states from which day to which day the subscription is frozen
    When the front desk confirms the card
    Then the card says the subscription is frozen
    And Sara Lind's member page shows the freeze

  # Covers: AC7
  @error
  Scenario: AS-2 A freeze over the year's limit is refused with the reason and no Confirm
    Given the intent box is on for Puls Träning
    And Sara Lind of Puls Träning has used all the freeze months allowed this year
    And the front desk at Puls Träning is on the overview
    When the front desk types "freeze sara lind 1 month injury" in the intent box
    Then the Freeze a subscription card shows the same refusal as Sara Lind's member page
    And the card offers no Confirm

  # Covers: AC5
  @edge
  Scenario: AS-3 Two members with the same name show as choices and Confirm waits for one
    Given the intent box is on for Puls Träning
    And Anna Berg and Anna Holm are members of Puls Träning
    And the front desk at Puls Träning is on the overview
    When the front desk types "freeze anna 2 months injury" in the intent box
    Then the member field offers Anna Berg and Anna Holm
    And Confirm is disabled
    When the front desk chooses Anna Holm
    Then the member field shows Anna Holm
    And Confirm is enabled

  # Covers: AC5
  @edge
  Scenario: AS-4 Too many matching members asks for more of the name
    Given the intent box is on for Nordic Fitness Group
    And more than 5 members of Nordic Fitness Group have a first name starting with "Anna"
    And the front desk at Nordic Fitness Group is on the overview
    When the front desk types "freeze anna" in the intent box
    Then the member field reads how many members match and asks to type more of the name

  # Covers: AC5
  @edge
  Scenario: AS-5 A suggested value is filled only after it is accepted
    Given the intent box is on for Puls Träning
    And Sara Lind is a member of Puls Träning with an active subscription and no freezes
    And the intent engine is fairly sure the reason in "freeze sara lind 2 months knee" is Injury
    And the front desk at Puls Träning is on the overview
    When the front desk types "freeze sara lind 2 months knee" in the intent box
    Then the reason field suggests Injury
    And Confirm is disabled
    When the front desk accepts the suggested reason
    Then the reason field shows Injury
    And Confirm is enabled

  # Covers: AC5
  @edge
  Scenario: AS-6 A member chosen by hand stays when more text is typed
    Given the intent box is on for Puls Träning
    And Anna Berg and Anna Holm are members of Puls Träning
    And the front desk at Puls Träning has typed "freeze anna" in the intent box and chosen Anna Holm
    When the front desk types " berg 2 months" after the text in the intent box
    Then the member field still shows Anna Holm

  # Covers: AC13, AC17
  @negative
  Scenario: AS-7 Deleting the text closes the card and saves nothing
    Given the intent box is on for Puls Träning
    And Sara Lind is a member of Puls Träning with an active subscription and no freezes
    And the front desk at Puls Träning has typed "freeze sara lind 2 months injury" in the intent box
    When the front desk deletes all the text in the intent box
    Then no intent card is shown
    And Sara Lind's member page shows no freeze

  # Covers: AC8
  @happy
  Scenario: AS-8 Front desk ends a member's freeze from the intent box
    Given the intent box is on for Puls Träning
    And Sara Lind of Puls Träning has a subscription in its binding period
    And Sara Lind has a 2-month freeze that started 10 days ago and pushed her binding date out
    And the front desk at Puls Träning is on the overview
    When the front desk types "end sara lind's freeze" in the intent box
    Then the first intent card is "End a freeze" under Members
    And the card says the freeze ends today
    And the card gives a binding date earlier than Sara Lind's member page shows
    When the front desk confirms the card
    Then Sara Lind's member page shows her freeze ending today
    And Sara Lind's member page shows the binding date the card gave

  # Covers: AC6, AC9
  @happy
  Scenario: AS-9 Front desk registers a new member with details read from the text
    Given the intent box is on for Puls Träning
    And no member of Puls Träning has the email erik.holm@example.se
    And the front desk at Puls Träning is on the overview
    When the front desk types "register new member Erik Holm erik.holm@example.se Solna Alla Gym" in the intent box
    Then the first intent card is "Register a new member" under Members
    And the card shows Erik Holm, erik.holm@example.se, Solna and Alla Gym
    And the card states the first charge
    When the front desk confirms the card
    Then the card links to Erik Holm's new member page
    And Erik Holm is a member of Puls Träning with home site Solna on Alla Gym

  # Covers: AC9
  @error
  Scenario: AS-10 Registering with an email already in use is refused in the card
    Given the intent box is on for Puls Träning
    And Sara Lind of Puls Träning has the email sara.lind@example.se
    And the front desk at Puls Träning is on the overview
    When the front desk types "register new member Sara Berg sara.lind@example.se Solna Alla Gym" in the intent box
    And the front desk confirms the card
    Then the card shows the same refusal the registration page shows for an email in use
    And Puls Träning has no member called Sara Berg

  # Covers: AC14
  @error
  Scenario: AS-11 With the generative model unavailable the card still registers a member
    Given the intent box is on for Puls Träning
    And the generative model is unavailable
    And the front desk at Puls Träning is on the overview
    When the front desk types "register new member Erik Holm erik.holm@example.se Solna Alla Gym" in the intent box
    Then the first intent card is "Register a new member" under Members
    And the name and email fields are empty
    When the front desk fills in Erik Holm and erik.holm@example.se and confirms the card
    Then Erik Holm is a member of Puls Träning

  # Covers: AC10
  @happy
  Scenario: AS-12 Front desk finds a member and opens their page from the card
    Given the intent box is on for Puls Träning
    And Sara Lind is a member of Puls Träning
    And the front desk at Puls Träning is on the overview
    When the front desk types "find sara lind" in the intent box
    Then the Find a member card lists Sara Lind
    When the front desk opens Sara Lind from the card
    Then Sara Lind's member page is shown

  # Covers: AC10
  @happy
  Scenario: AS-13 Show all in Members opens the Members list with the same search
    Given the intent box is on for Nordic Fitness Group
    And more than 10 members of Nordic Fitness Group are called Anna
    And the front desk at Nordic Fitness Group is on the overview
    When the front desk types "find anna" in the intent box
    Then the Find a member card lists 10 members and the total that match
    When the front desk chooses "Show all in Members"
    Then the Members list is shown with "anna" in its search

  # Covers: AC11
  @happy
  Scenario: AS-14 Front desk sees a member's subscription in the card
    Given the intent box is on for Puls Träning
    And Sara Lind is a member of Puls Träning with an active subscription
    And the front desk at Puls Träning is on the overview
    When the front desk types "show sara lind's subscription" in the intent box
    Then the card shows Sara Lind's plan, price, binding date, access card and status as her member page shows them
    When the front desk chooses "Open member"
    Then Sara Lind's member page is shown

  # Covers: AC12, AC17
  @happy
  Scenario: AS-15 The owner changes the notice period and sees how many members it applies to
    Given the intent box is on for Puls Träning
    And the notice period at Puls Träning is 30 days
    And the owner of Puls Träning is on the overview
    When the owner types "notice period 60 days" in the intent box
    Then the first intent card is "Change a setting" under Settings
    And the card shows 30 days changing to 60 days
    And the card says it applies to all active members of Puls Träning, with their number
    And the card says notice already given keeps its dates
    When the owner confirms the card
    Then Settings shows a notice period of 60 days

  # Covers: AC12
  @error
  Scenario: AS-16 A setting outside its allowed range is refused
    Given the intent box is on for Puls Träning
    And the owner of Puls Träning is on the overview
    When the owner types "notice period 400 days" in the intent box
    Then the Change a setting card shows the allowed range for the notice period
    And the card offers no Confirm

  # Covers: AC4
  @negative
  Scenario: AS-17 Front desk gets no card for changing a setting
    Given the intent box is on for Puls Träning
    And the front desk at Puls Träning is on the overview
    When the front desk types "notice period 60 days" in the intent box
    Then no "Change a setting" card is shown

  # Covers: AC4
  @negative
  Scenario: AS-18 Text about something else opens no card
    Given the intent box is on for Puls Träning
    And the front desk at Puls Träning is on the overview
    When the front desk types "order pizza for the office" in the intent box
    Then no intent card is shown

  # Covers: AC4
  @happy
  Scenario: AS-19 Tab accepts the completion and Enter acts on the first card
    Given the intent box is on for Puls Träning
    And the front desk at Puls Träning is on the overview
    When the front desk types "freeze a sub" in the intent box
    Then the intent box shows the rest of "Freeze a subscription" as greyed text
    When the front desk presses Tab
    Then the intent box reads "freeze a subscription"
    When the front desk presses Enter
    Then the cursor is in the first field of the Freeze a subscription card

  # Covers: AC14
  @error
  Scenario: AS-20 With the intent engine unavailable the box is hidden and the nav still works
    Given the intent box is on for Puls Träning
    And the decision model is unavailable
    And the front desk at Puls Träning is on the overview
    When the front desk types "freeze sara lind 2 months injury" in the intent box
    Then the intent box is hidden without an error message
    And the front desk can open Members from the nav

  # Covers: AC2
  @happy
  Scenario: AS-21 The owner turns the intent box on and accepts both vendors
    Given the intent box is off for Puls Träning
    And the owner of Puls Träning is on Settings
    When the owner turns on the intent box
    Then Settings names TypeSafe in the United States and Grunden in Sweden as sub-processors
    When the owner accepts
    Then the intent box is shown on the overview

  # Covers: AC2
  @negative
  Scenario: AS-22 Front desk cannot turn the intent box on
    Given the intent box is off for Puls Träning
    And the front desk at Puls Träning is signed in
    When the front desk opens the overview
    Then no intent box is shown
    And Settings offers the front desk no switch for the intent box

  # Covers: AC3
  @happy
  Scenario: AS-23 Staff see the vendor notice once before their first use
    Given the intent box is on for Puls Träning
    And a site manager of Puls Träning has never used the intent box
    When the site manager puts the cursor in the intent box
    Then a notice says that what is typed goes to TypeSafe in the United States and Grunden in Sweden
    When the site manager acknowledges the notice and reloads the overview
    And the site manager puts the cursor in the intent box again
    Then no notice is shown

  # Covers: AC15
  @edge
  Scenario: AS-24 On a desk tablet the cards stack and only the first is open
    Given the intent box is on for Puls Träning
    And the front desk at Puls Träning is on the overview on a screen 800 px wide
    When the front desk types "freeze sara" in the intent box
    Then the intent cards are stacked in one column
    And only the first card is open

  # Covers: AC15
  @edge
  Scenario: AS-25 Below 768 px the intent box is hidden
    Given the intent box is on for Puls Träning
    When the front desk at Puls Träning opens the overview on a screen 600 px wide
    Then no intent box is shown

  # Covers: AC1, AC21
  @regression
  Scenario: AS-26 With the intent box on, freezing from the member page works as before
    Given the intent box is on for Puls Träning
    And Sara Lind is a member of Puls Träning with an active subscription and no freezes
    And the front desk at Puls Träning is on Sara Lind's member page
    When the front desk freezes Sara Lind's subscription for 2 months from the actions panel
    Then Sara Lind's member page shows the freeze
    And the nav shows Overview, Members, Classes and Access, as it does for front desk today

  # Covers: AC1, AC21
  @regression
  Scenario: AS-27 With the intent box off, the tenant pages are as they are today
    Given the intent box is off for Puls Träning
    And the front desk at Puls Träning is signed in
    When the front desk opens the overview
    Then no intent box is shown
    And the nav shows Overview, Members, Classes and Access, as it does for front desk today
```

## 5. Coverage

| Criterion | Browser scenarios | Lower-level obligation |
| -- | -- | -- |
| AC1 | AS-26, AS-27 | ⌘K/Ctrl+K focus: component test |
| AC2 | AS-21, AS-22 | the acceptance event, and the switch hidden for `key_account` tenants: unit |
| AC3 | AS-23 | nothing sent before acknowledgement: unit on the ask route |
| AC4 | AS-1, AS-17, AS-18, AS-19 | appear and stay thresholds, the on-topic check, at most three cards: unit (seam 1) |
| AC5 | AS-1, AS-3, AS-4, AS-5, AS-6 | field state thresholds, at most 3 chips: unit |
| AC6 | AS-9 | both checks for a typed detail, a value not in the text stays a suggestion: unit |
| AC7 | AS-1, AS-2 | the freeze preview over a month end and in a leap year, each refusal: unit |
| AC8 | AS-8 | ending a finished freeze is refused: unit |
| AC9 | AS-9, AS-10 | the first charge in the preview: unit |
| AC10 | AS-12, AS-13 | matching by email, phone and card id: unit |
| AC11 | AS-14 | none |
| AC12 | AS-15, AS-16 | the affected count, each setting's range: unit |
| AC13 | AS-7 | leaving the page saves nothing: unit on the card state |
| AC14 | AS-11, AS-20 | the breaker opens after 3 failures and closes after 60 seconds: unit |
| AC15 | AS-24, AS-25 | none |
| AC16 | none | what a candidate carries, at most 5 sent, tenant isolation: unit (seam 1) |
| AC17 | AS-1, AS-7, AS-15 (the test reads the events through `withDb`) | the event fields: unit |
| AC18 | none | masking, logging after the response, a failed log dropped, the 30-day retention job: unit |
| AC19 | none | the 5,000 daily cap and its `errors` row, 429 handling: unit |
| AC20 | none | `npm run intent:measure` with the live models, run by a person before release; not in CI |
| AC21 | AS-26, AS-27 | none |

Reduced motion (no animation, a still skeleton) is checked by hand in review; Playwright here runs without reduced motion.

## 6. Environment

- **App:** `playwright.config.ts` starts its own `npm run dev` on `127.0.0.1:3100` (`E2E_PORT` to move it), against a database from `npm run db:reset -- --scale small`. Verified for the existing app. The intent box, its cards and the `intent_box` switch do not exist yet: **missing**, built by the Spec's tickets.
- **Accounts:** personas through `personaFor(role, tenantName)` and `signIn` in `tests/e2e/helpers.ts`; front desk, site manager and owner exist for Puls Träning and Nordic Fitness Group. Verified.
- **Data:** tests share one SQLite file and run serially (`workers: 1`). `withDb` opens it read-only and `cleanMember` only picks an existing seed member, so neither can set up a named member. Sara Lind, Anna Berg and Anna Holm, their subscriptions, binding dates and freezes, and the `intent_box` flag come from a writable fixture under `tests/e2e/intent-box/` modelled on `tests/e2e/class-fill/hornstull.ts`: its own `better-sqlite3` handle, rows placed relative to the seeded today, everything removed when the test ends, pass or fail. This fixture is **missing**. Erik Holm is created through the card by the scenarios that register him; the fixture's teardown removes him by email. Nordic Fitness Group's many Annas (AS-4, AS-13) come from the seed: a seeded database had 46 active members named Anna. Verified.
- **Outside services:** the intent engine is the deterministic fake from ADR-0010, the default in development and CI. The scriptable answers and the "unavailable" switches the scenarios need (Q2) are **missing** and come with the engine ticket. No test calls TypeSafe, Grunden or Langfuse.
- **Seed test:** `tests/e2e/seed.spec.ts` signs in as Puls Träning's front desk and opens `/app`. Verified.

## 7. CI contract

- The PR evidence job reads the Gherkin from BCPLA-85 (`.github/scripts/bdd-pr-comment.cjs`, `parseGherkin`), never from this file. `npm run spec:check -- specs/BCPLA-85-brief.md` checks this copy with the same parser.
- Each test carries the tags `@BCPLA-85`, `@intent-box`, its type tag and `@acceptance`, and its title equals the scenario name with its id, for example `AS-1 Front desk freezes a subscription from the intent box`.
- Each Given, When, Then, And line is a named `test.step` with the same words. Tests record video and trace through `recordEvidence` in `tests/e2e/evidence.ts`.
- One test per scenario under `tests/e2e/intent-box/`, file name from the scenario name, with a `// spec: specs/intent-box.md` header pointing at the planner's plan.
- Implementation tickets say which scenarios they make pass with a `Covers: AS-n` line, written by `/to-tickets`.

## 8. Request for the planner (for later)

Blocked until the intent box runs locally with the scriptable fake (6).

```text
Create a test plan for BCPLA-85 from specs/BCPLA-85-brief.md, using tests/e2e/seed.spec.ts.
Recheck the Spec on https://linear.app/monterro-demo/issue/BCPLA-85 and refresh the brief if its
scenarios changed. BCPRO-159 and the map BCPLA-59 are supporting context.
Plan one test per approved browser scenario. Its title must equal the full
scenario name, including the ID. Preserve its tags and add @acceptance.
Copy each Given/When/Then/And/But line word for word as a named test step;
describe executable UI actions underneath it without changing the expectation.
Use user-facing locators and web-first assertions. Record every test with
recordEvidence from tests/e2e/evidence.ts. Use the deterministic fake intent
engine and its scriptable answers; never call TypeSafe, Grunden or Langfuse.
Keep tests independent: create the members each test names and set the
intent_box flag in the test.
List newly discovered requirement gaps separately for a product decision.
```
