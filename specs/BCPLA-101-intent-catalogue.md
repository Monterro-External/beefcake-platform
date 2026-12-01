# BCPLA-101 Signposts, view links and Wrong? in the intent box

## Application Overview

**Spec:** BCPLA-101 (Linear: https://linear.app/monterro-demo/issue/BCPLA-101). Gherkin: `specs/BCPLA-101-brief.md` section 4 (AS-1..AS-12), copied word for word into the steps below; the Spec wins over the brief.
**Seed:** `tests/e2e/intent-catalogue/seed.spec.ts` (flag on for Puls Träning, Sara Lind, scripted fake, front desk on `/app`).

**Conventions for every test**
- File `tests/e2e/intent-catalogue/as-<n>-<slug>.spec.ts`, header `// spec: specs/BCPLA-101-intent-catalogue.md` and `// seed: tests/e2e/intent-catalogue/seed.spec.ts`.
- `import { expect, recordEvidence } from '../evidence'; import { intentBox, intentCard, intentCards, openAs, test, typeInIntentBox } from '../intent-box/intent-box';` then `test.use(recordEvidence)`.
- `test.describe('Signposts, view links and Wrong? in the intent box', { tag: ['@acceptance', '@intent-box'] }, ...)`; each test: title = scenario name with id, `tag: ['@BCPLA-101', '<type>', optional '@smoke']`; every Given/When/Then line is a named `test.step`; one page per test; `test.setTimeout(90_000)`.
- Arrangement is per test via the `intentBox` fixture (`arrange.flag`, `arrange.member`, `arrange.fake`), all undone when the test ends. Sign in with `openAs(page, context, 'front_desk' | 'owner', 'Puls Träning', path?)`. To switch persona mid-test use the header "Acting as" combobox.
- No test calls TypeSafe, Grunden or Langfuse. Measurement, cost, calibration and Langfuse scores are out of scope.
- Locators: intent box = textbox "Intent box"; view link = region "View link" containing link "Open <view>" and button "Wrong?"; intent cards = region "Intent cards" (`intentCard(page, 'Freeze a subscription')` is group by name); thanks text = "Thanks, we'll look at it." (rendered as a status element under the box). Front desk nav: Overview, Members, Classes, Access. Owner nav has Payments (not verified in the browser).
- "No intent card is shown" = `await expect(page.getByRole('region', { name: 'Intent cards' })).toHaveCount(0)`; "no view link is shown" = `await expect(page.getByRole('region', { name: 'View link' })).toHaveCount(0)`. Always call `expectAnswered(page)` (via `typeInIntentBox`) before asserting absence, so the check is not made before the answer arrives.

**Findings from exploring the running app (front desk, Puls Träning)**
- AS-1 verified: typing "book erik on spinning tomorrow" shows region "View link" with heading "Classes", link "Open Classes" (href `/app/classes`) and button "Wrong?"; no "Intent cards" region.
- AS-10 verified: pressing "Wrong?" on that link closes it and a status shows "Thanks, we'll look at it."
- AS-5 verified: typing "visa betalningar" as front desk shows no "Intent cards" and no "View link" regions; the thanks text is gone once staff type again.
- Everything else is marked "(not verified)" below; the budget went to the seed, AS-1, AS-10 and AS-5.

**Open questions**
1. AS-2: the seed scripts no member-mention answer for "säg upp sara linds medlemskap". The Gherkin expects Members searched for Sara Lind, so the fake must resolve the member lookup (the intent box's member lookup finds "sara lind" in the text). If the fake needs a `...mentioned` answer in the script, which name and key does BCPLA-109 use? The test copies the seed answer only.
2. AS-2 and AS-3: "the Members list shows Sara Lind" does not say whether other rows may show. Planned assertion: Sara Lind's row is visible and the search field or URL carries the member words. Confirm.
3. AS-4: should "Payments opens" be asserted as URL path `/app/payments` and heading "Payments"? The path is assumed (not verified).
4. AS-8 and AS-9: the seed gives "freeze sara lind 2 months injury" a view answer Members, yet no link may show next to the card (AC5). Confirmed as intended.
5. AS-9 and AS-11: the scenario says the front desk "has the card open" or "has typed"; the plan types the text and waits for the card. Confirm no other setup is meant.
6. AS-12: "the owner tries to type" is planned as fill plus an assertion that the box is gone (as AS-20 of BCPLA-85). Confirm.

**Edge cases the scenarios do not cover, for QA approval (no tests until approved)**
- E1 Wrong? on a card, then typing again: the thanks text goes away, as AC6 says "until staff type again".
- E2 Wrong? twice in a row on two different asks: each shows the thanks text, one per press.
- E3 Enter on an ask with a signpost only (AS-1 text): nothing opens, since AC3's Enter applies to view links of on-topic texts.
- E4 Enter with a view link for a role without the view (front desk, "visa betalningar"): nothing opens.
- E5 AS-4 text as site manager: whether Payments is offered depends on the role's permission.
- E6 Member named in a Members signpost that matches two members: Members opens searched for both names.
- E7 Text with an unknown member for Give notice: Members opens unsearched (AC1, last clause).
- E8 Clearing the box with a link showing removes the link.
- E9 Tab order: link then "Wrong?" reachable by keyboard.
- E10 Wrong? on an intent card with a confirm already done (card shows result): behaviour undefined in the Spec.

## Test Scenarios

### 1. BCPLA-101 acceptance scenarios

**Seed:** `tests/e2e/intent-catalogue/seed.spec.ts`

#### 1.1. AS-1 Booking a class offers Classes instead of an intent card

**File:** `tests/e2e/intent-catalogue/as-1-booking-a-class-offers-classes-instead-of-an-intent-card.spec.ts`

**Steps:**
  1. Tags: @BCPLA-101 @intent-box @acceptance @happy @smoke. Arrange: arrange.flag('Puls Träning', true); await arrange.fake({ answers: [{ text: 'book erik on spinning tomorrow', decide: { on_topic: 0.95, intent: { 'Book a class': 0.8 } } }] }). Step: Given the intent box is on for Puls Träning
    - expect: Flag is set; nothing visible yet.
  2. And the intent engine takes "book erik on spinning tomorrow" for the signpost Book a class (the fake script above)
    - expect: Fake is scripted for this browser context.
  3. And the front desk at Puls Träning is on the overview: openAs(page, context, 'front_desk', 'Puls Träning')
    - expect: Textbox "Intent box" is visible on /app.
  4. When the front desk types "book erik on spinning tomorrow" in the intent box (typeInIntentBox)
    - expect: The box has an answer (aria-busy false).
  5. Then no intent card is shown
    - expect: Region "Intent cards" has count 0.
  6. And the intent box offers "Open Classes"
    - expect: Region "View link" is visible with heading "Classes", link "Open Classes" (href /app/classes) and button "Wrong?". Verified in the browser.

#### 1.2. AS-2 Giving notice opens Members searched for the member

**File:** `tests/e2e/intent-catalogue/as-2-giving-notice-opens-members-searched-for-the-member.spec.ts`

**Steps:**
  1. Tags: @BCPLA-101 @intent-box @acceptance @happy. Arrange: arrange.flag('Puls Träning', true); arrange.member({ name: 'Sara Lind' }); await arrange.fake({ answers: [{ text: 'säg upp sara linds medlemskap', decide: { on_topic: 0.95, intent: { 'Give notice on a subscription': 0.8 } } }] }). Step: Given the intent box is on for Puls Träning
    - expect: Flag is set.
  2. And Sara Lind is a member of Puls Träning
    - expect: Arranged member Sara Lind exists with an active subscription.
  3. And the intent engine takes "säg upp sara linds medlemskap" for the signpost Give notice on a subscription
    - expect: Fake is scripted.
  4. And the front desk at Puls Träning has typed "säg upp sara linds medlemskap" in the intent box: openAs front_desk, then typeInIntentBox
    - expect: Region "View link" with link "Open Members" is visible; no "Intent cards" region. (not verified)
  5. When the front desk opens "Open Members": click link "Open Members"
    - expect: The page navigates to /app/members. (not verified)
  6. Then the Members list shows Sara Lind
    - expect: Members page is searched for Sara Lind and a row with link "Sara Lind" is visible. (not verified; see open questions 1 and 2)

#### 1.3. AS-3 Front desk asking who has not paid is offered the Overview

**File:** `tests/e2e/intent-catalogue/as-3-front-desk-asking-who-has-not-paid-is-offered-the-overview.spec.ts`

**Steps:**
  1. Tags: @BCPLA-101 @intent-box @acceptance @edge. Arrange: arrange.flag('Puls Träning', true); await arrange.fake({ answers: [{ text: 'vilka har inte betalat', decide: { on_topic: 0.95, intent: { 'Who has not paid': 0.8 } } }] }). Step: Given the intent box is on for Puls Träning
    - expect: Flag is set.
  2. And the intent engine takes "vilka har inte betalat" for the signpost Who has not paid
    - expect: Fake is scripted.
  3. And the front desk at Puls Träning is on Members: openAs(page, context, 'front_desk', 'Puls Träning', '/app/members')
    - expect: Heading "Members" visible, textbox "Intent box" visible.
  4. When the front desk types "vilka har inte betalat" in the intent box
    - expect: Answer received.
  5. Then no intent card is shown
    - expect: Region "Intent cards" has count 0. (not verified)
  6. And the intent box offers "Open Overview"
    - expect: Region "View link" shows link "Open Overview" (href /app) and button "Wrong?". (not verified)

#### 1.4. AS-4 The owner opens Payments from the intent box

**File:** `tests/e2e/intent-catalogue/as-4-the-owner-opens-payments-from-the-intent-box.spec.ts`

**Steps:**
  1. Tags: @BCPLA-101 @intent-box @acceptance @happy @smoke. Arrange: arrange.flag('Puls Träning', true); await arrange.fake({ answers: [{ text: 'visa betalningar', decide: { on_topic: 0.95, intent: { 'Something else': 0.8 }, view: { Payments: 0.8 } } }] }). Step: Given the intent box is on for Puls Träning
    - expect: Flag is set.
  2. And the intent engine takes "visa betalningar" for the view Payments
    - expect: Fake is scripted.
  3. And the owner of Puls Träning is on the overview: openAs(page, context, 'owner', 'Puls Träning')
    - expect: Intent box visible; owner nav shows Payments. (not verified)
  4. When the owner types "visa betalningar" in the intent box and presses Enter: fill, wait for the "Open Payments" link in region "View link", then press Enter in the box
    - expect: Link "Open Payments" appears before Enter. (not verified)
  5. Then Payments opens
    - expect: URL is /app/payments and heading "Payments" is visible; the Payments nav link has aria-current "page". (not verified; see open question 3)

#### 1.5. AS-5 Front desk is not offered Payments

**File:** `tests/e2e/intent-catalogue/as-5-front-desk-is-not-offered-payments.spec.ts`

**Steps:**
  1. Tags: @BCPLA-101 @intent-box @acceptance @negative. Arrange: arrange.flag('Puls Träning', true); await arrange.fake({ answers: [{ text: 'visa betalningar', decide: { on_topic: 0.95, intent: { 'Something else': 0.8 }, view: { Payments: 0.8 } } }] }). Step: Given the intent box is on for Puls Träning
    - expect: Flag is set.
  2. And the intent engine takes "visa betalningar" for the view Payments
    - expect: Fake is scripted.
  3. And the front desk at Puls Träning is on the overview: openAs(page, context, 'front_desk', 'Puls Träning')
    - expect: Intent box visible.
  4. When the front desk types "visa betalningar" in the intent box
    - expect: Answer received (typeInIntentBox).
  5. Then no intent card is shown
    - expect: Region "Intent cards" has count 0. Verified.
  6. And no view link is shown
    - expect: Region "View link" has count 0. Verified.

#### 1.6. AS-6 Front desk changing a setting gets neither an intent card nor a link

**File:** `tests/e2e/intent-catalogue/as-6-front-desk-changing-a-setting-gets-neither-an-intent-card-nor-a-link.spec.ts`

**Steps:**
  1. Tags: @BCPLA-101 @intent-box @acceptance @negative. Arrange: arrange.flag('Puls Träning', true); await arrange.fake({ answers: [{ text: 'uppsägningstid 60 dagar', decide: { on_topic: 0.95, intent: { 'Change a setting': 0.8 }, view: { Settings: 0.8 } } }] }). Step: Given the intent box is on for Puls Träning
    - expect: Flag is set.
  2. And the intent engine takes "uppsägningstid 60 dagar" for Change a setting and the view Settings
    - expect: Fake is scripted.
  3. And the front desk at Puls Träning is on the overview: openAs(page, context, 'front_desk', 'Puls Träning')
    - expect: Intent box visible.
  4. When the front desk types "uppsägningstid 60 dagar" in the intent box
    - expect: Answer received.
  5. Then no intent card is shown
    - expect: Region "Intent cards" has count 0. (not verified)
  6. And no view link is shown
    - expect: Region "View link" has count 0. (not verified)

#### 1.7. AS-7 An on-topic text that fits nothing shows nothing

**File:** `tests/e2e/intent-catalogue/as-7-an-on-topic-text-that-fits-nothing-shows-nothing.spec.ts`

**Steps:**
  1. Tags: @BCPLA-101 @intent-box @acceptance @negative. Arrange: arrange.flag('Puls Träning', true); await arrange.fake({ answers: [{ text: 'flytta alla pass till nästa vecka', decide: { on_topic: 0.95, intent: { 'Something else': 0.8 }, view: { 'No page': 0.8 } } }] }). Step: Given the intent box is on for Puls Träning
    - expect: Flag is set.
  2. And the intent engine takes "flytta alla pass till nästa vecka" for Something else and no view
    - expect: Fake is scripted.
  3. And the owner of Puls Träning is on the overview: openAs(page, context, 'owner', 'Puls Träning')
    - expect: Intent box visible.
  4. When the owner types "flytta alla pass till nästa vecka" in the intent box
    - expect: Answer received.
  5. Then no intent card is shown
    - expect: Region "Intent cards" has count 0. (not verified)
  6. And no view link is shown
    - expect: Region "View link" has count 0. (not verified)

#### 1.8. AS-8 An intent card is shown without a view link

**File:** `tests/e2e/intent-catalogue/as-8-an-intent-card-is-shown-without-a-view-link.spec.ts`

**Steps:**
  1. Tags: @BCPLA-101 @intent-box @acceptance @edge. Arrange: arrange.flag('Puls Träning', true); arrange.member({ name: 'Sara Lind' }); await arrange.fake({ answers: [{ text: 'freeze sara lind 2 months injury', decide: { on_topic: 0.95, intent: { 'Freeze a subscription': 0.8 }, view: { Members: 0.8 } } }] }). Step: Given the intent box is on for Puls Träning
    - expect: Flag is set.
  2. And Sara Lind is a member of Puls Träning with an active subscription
    - expect: Arranged member has an active subscription.
  3. And the intent engine takes "freeze sara lind 2 months injury" for Freeze a subscription and the view Members
    - expect: Fake is scripted.
  4. And the front desk at Puls Träning is on the overview: openAs(page, context, 'front_desk', 'Puls Träning')
    - expect: Intent box visible.
  5. When the front desk types "freeze sara lind 2 months injury" in the intent box
    - expect: Answer received.
  6. Then the Freeze a subscription intent card is shown
    - expect: intentCard(page, 'Freeze a subscription') is visible. (not verified)
  7. And no view link is shown
    - expect: Region "View link" has count 0. (not verified)

#### 1.9. AS-9 Front desk reports a wrong intent card

**File:** `tests/e2e/intent-catalogue/as-9-front-desk-reports-a-wrong-intent-card.spec.ts`

**Steps:**
  1. Tags: @BCPLA-101 @intent-box @acceptance @happy. Arrange: arrange.flag('Puls Träning', true); arrange.member({ name: 'Sara Lind' }); await arrange.fake({ answers: [{ text: 'freeze sara lind 2 months injury', decide: { on_topic: 0.95, intent: { 'Freeze a subscription': 0.8 }, view: { Members: 0.8 } } }] }). Step: Given the intent box is on for Puls Träning
    - expect: Flag is set.
  2. And Sara Lind is a member of Puls Träning with an active subscription
    - expect: Arranged member exists.
  3. And the front desk at Puls Träning has the Freeze a subscription intent card open for "freeze sara lind 2 months injury": openAs front_desk, typeInIntentBox
    - expect: intentCard(page, 'Freeze a subscription') is visible and open. (not verified)
  4. When the front desk presses "Wrong?" on the intent card: click button "Wrong?" inside the card
    - expect: The press is accepted. (not verified)
  5. Then the intent card closes
    - expect: Group "Freeze a subscription" is no longer visible. (not verified)
  6. And the intent box says "Thanks, we'll look at it."
    - expect: Text "Thanks, we'll look at it." is visible under the box (a status element). (card case not verified; same text verified for the view link)

#### 1.10. AS-10 Front desk reports a wrong view link

**File:** `tests/e2e/intent-catalogue/as-10-front-desk-reports-a-wrong-view-link.spec.ts`

**Steps:**
  1. Tags: @BCPLA-101 @intent-box @acceptance @edge. Arrange: arrange.flag('Puls Träning', true); await arrange.fake({ answers: [{ text: 'book erik on spinning tomorrow', decide: { on_topic: 0.95, intent: { 'Book a class': 0.8 } } }] }). Step: Given the intent box is on for Puls Träning
    - expect: Flag is set.
  2. And the front desk at Puls Träning is offered "Open Classes" for "book erik on spinning tomorrow": openAs front_desk, typeInIntentBox
    - expect: Region "View link" shows link "Open Classes". Verified.
  3. When the front desk presses "Wrong?" on the view link: click button "Wrong?" in region "View link"
    - expect: The press is accepted.
  4. Then the view link closes
    - expect: Region "View link" has count 0. Verified.
  5. And the intent box says "Thanks, we'll look at it."
    - expect: Text "Thanks, we'll look at it." is visible under the box. Verified.

#### 1.11. AS-11 Front desk still freezes a subscription when fields are asked in a second step

**File:** `tests/e2e/intent-catalogue/as-11-front-desk-still-freezes-a-subscription-when-fields-are-asked-in-a-second-step.spec.ts`

**Steps:**
  1. Tags: @BCPLA-101 @intent-box @acceptance @regression @smoke. Arrange: arrange.flag('Puls Träning', true); arrange.member({ name: 'Sara Lind' }) (no freezes, the default); await arrange.fake({ answers: [{ text: 'freeze sara lind 2 months injury', decide: { on_topic: 0.95, intent: { 'Freeze a subscription': 0.8 }, view: { Members: 0.8 } } }] }). Step: Given the intent box is on for Puls Träning
    - expect: Flag is set.
  2. And Sara Lind is a member of Puls Träning with an active subscription and no freezes
    - expect: Arranged member has no freezes (freezesOf is empty).
  3. And the front desk at Puls Träning has typed "freeze sara lind 2 months injury" in the intent box: openAs front_desk, typeInIntentBox
    - expect: Group "Freeze a subscription" is visible. (not verified)
  4. When the front desk confirms the Freeze a subscription intent card: click the card's confirm button (name taken from the BCPLA-85 freeze test)
    - expect: The card submits. (not verified)
  5. Then the intent card says Sara Lind's subscription is frozen for 2 months
    - expect: Card text states Sara Lind's subscription is frozen for 2 months, as in BCPLA-85. (not verified; exact wording copied from the BCPLA-85 test)

#### 1.12. AS-12 With the intent engine unavailable no view link is offered

**File:** `tests/e2e/intent-catalogue/as-12-with-the-intent-engine-unavailable-no-view-link-is-offered.spec.ts`

**Steps:**
  1. Tags: @BCPLA-101 @intent-box @acceptance @error. Arrange: arrange.flag('Puls Träning', true); await arrange.fake({ unavailable: ['decide'] }) as in tests/e2e/intent-box/as-20-*.spec.ts. Step: Given the intent box is on for Puls Träning
    - expect: Flag is set.
  2. And the intent engine is unavailable (the fake script above)
    - expect: Fake is scripted.
  3. And the owner of Puls Träning is on the overview: openAs(page, context, 'owner', 'Puls Träning'); expect the box visible
    - expect: Intent box visible before typing.
  4. When the owner tries to type "visa betalningar": wait for the response of /app/intent/ask, fill the box
    - expect: Response status 200 with body { available: false }.
  5. Then the intent box is hidden
    - expect: Textbox "Intent box" count 0; no region "View link"; no alert with text. (not verified for the owner)
  6. And the nav still shows Payments
    - expect: Banner navigation has link "Payments" visible. (not verified)
