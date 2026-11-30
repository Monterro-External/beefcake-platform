# Intent catalogue check (BCPLA-63)

The "Intent catalogue" of Product Ticket BCPRO-159, checked row by row against
the code, the glossary and the ADRs at `origin/develop` `553df63`, 2026-11-30.
Research note on a branch that is never merged; nothing here changes behaviour.

Sources: the repo only, plus the catalogue text read from BCPRO-159 in Linear.
Every claim carries a `file:line`. Path prefixes used below:

| Prefix | Path |
|---|---|
| `T/` | `src/app/(tenant)/app/` |
| `A/` | `src/app/actions/` |
| `D/` | `src/domain/` |
| `R/` | `src/db/repositories/` |
| `X/` | `src/export/` |
| `S` | `src/lib/session.ts` |
| `G` | `docs/domain-glossary.md` |

Roles: O owner, S site manager, F front desk. "Ticket" is the catalogue's Roles
column; "Code" is what `PERMISSIONS` (`S:76-94`) and the page gates allow.

## How roles are decided

- One table, `PERMISSIONS` (`S:76-94`), read by `can()` (`S:98-104`) and
  `requirePermission()` (`S:106-110`).
- Beefcake staff impersonating a tenant pass every `*.read` and no write
  (`S:99-102`). The catalogue has no column for them; every Know intent is open
  to them, no Do or Change intent is.
- Nothing is scoped by site. A user's site is resolved (`S:159-160`) and never
  used for authorisation: `tenantScopeFor()` is tenant-wide (`S:184-207`). A
  site manager or front-desk user acts on every site of the tenant.
- The nav hides items by permission (`T/layout.tsx:19-32`). Overview and
  Classes need none (`T/layout.tsx:20,22`).
- Only Payments, the run page, Reports, the export route, Settings and New
  member check a permission in the page itself (`T/payments/page.tsx:75`,
  `T/payments/[runId]/page.tsx:59`, `T/reports/page.tsx:62`,
  `T/reports/export/[report]/route.ts:42`, `T/settings/page.tsx:44`,
  `T/members/new/page.tsx:25`). Members, the member page, Classes, the roster
  and Access have no page gate (`T/members/page.tsx:54-58`,
  `T/members/[memberId]/page.tsx:55-59`, `T/classes/page.tsx:43-47`,
  `T/classes/[classId]/page.tsx:41-45`, `T/access/page.tsx:42-46`); today that
  changes nothing, since all three tenant roles hold `members.read` and
  `access.read` (`S:77,89`).

## Corrected table

The catalogue has 31 rows, not the 28 or 29 the ticket's text says elsewhere.

### Overview

| # | Catalogue intent | Carried out by | Real fields | Limited by | Roles: ticket → code |
|---|---|---|---|---|---|
| 1 | Today's status (Know) | `T/page.tsx:49`, no action; reads `membershipSummary`, `revenueByPeriod`, `classFillBySite`, `syncLagBySite`, `tenantHealth` (`T/page.tsx:67-101`) | None for the page; the dunning card takes `q`, `status`, `reason`, `site` (`T/_dunning/filter.ts:43`) | Not "today": figures are 30-day, 12-period and 84-day windows (`T/page.tsx:67-68,98-99`). Content depends on role: payments tiles need `payments.read`, churn and health need `reports.read`, the dunning card `dunning.read` (`T/page.tsx:63-65,145,163,186,261,337`) | O S F → O S F, but F sees only active members, class fill, the stale-site callout and dunning |

### Members and subscriptions

| # | Catalogue intent | Carried out by | Real fields (required marked *) | Limited by | Roles: ticket → code |
|---|---|---|---|---|---|
| 2 | Find a member (Know) | `T/members/page.tsx:73-74` → `listMembersWithSite`, `countMembers`; rule in `memberSearchCondition` (`R/members.ts:35`) | `q`: substring of name, email, phone or card number (`R/members.ts:28-45`, `T/members/filters.tsx:51`); `site` (`T/members/filters.tsx:57-68`); `status`: `active`, `blocked`, `former` shown as Archived (`T/members/page.tsx:66-69`, `T/members/filters.tsx:75-78`) | 40 per page (`T/members/page.tsx:38`). Status is the member's status, not the subscription's effective status: frozen and notice-given cannot be filtered | O S F → O S F (`S:77`) |
| 3 | Show a member's membership (Know) | `T/members/[memberId]/page.tsx:185-227`; status from `effectiveStatus()` (`D/subscriptions.ts:32`, called `T/members/[memberId]/page.tsx:83-86`) | member* | None. Shows plan, price, site scope, home site, started, binding until, notice given, ends, card | O S F → O S F |
| 4 | Register a new member (Do) | `createMember()` (`A/subscriptions.ts:469`); `prorateFirstPeriod()` (`D/proration.ts:135`) | name* (2+ characters, `A/subscriptions.ts:475`); email* (pattern, `A/subscriptions.ts:476-478`); home site* (must be the tenant's, `A/subscriptions.ts:480-485`); plan* (`A/subscriptions.ts:487-488`); birth year (no check in the action; column is NOT NULL, `src/db/schema.ts:103`; form pre-fills current year minus 32 and bounds it to 14-100 years old, `T/members/new/form.tsx:24,93-94`); phone (optional: no check, stored trimmed, may be empty, `A/subscriptions.ts:521`, `T/members/new/form.tsx:79-84`); issue a card (boolean, default on, `T/members/new/form.tsx:27`) | Email unique within the tenant (`A/subscriptions.ts:490-497`). Subscription starts today (`A/subscriptions.ts:538`). Binding set from the plan (`A/subscriptions.ts:540`). First period pro-rated and to be taken at the desk (`A/subscriptions.ts:506-510,588`). Welcome email queued (`A/subscriptions.ts:569-582`). The form offers active plans only (`T/members/new/page.tsx:31`); the action accepts an inactive one (`R/subscriptions.ts:72-82`). The ticket's "limited by" is a card behaviour, not a rule | O S F → O S F (`members.write`, `A/subscriptions.ts:471`, `S:78`) |
| 5 | Freeze a membership (Do) | `freezeSubscription()` (`A/subscriptions.ts:97`); `decideFreeze()` (`D/freezes.ts:124`), `extendBinding()` (`D/freezes.ts:96`) | subscription*; start date* (default today, `T/members/[memberId]/actions-panel.tsx:72,111-117`); months* (whole, 1 to the limit, `D/freezes.ts:39,46`, `actions-panel.tsx:125`); reason* (travel, injury, parental leave, work, other, `actions-panel.tsx:40-46`; the action takes any string, `A/subscriptions.ts:101`) | `max_freeze_months` → `too_long` (`D/freezes.ts:131-133`). `max_freeze_months_per_year` → `annual_limit`, over the 12 months before the start, days/30, half a month of slack (`D/freezes.ts:141-147`). Not in the past (`D/freezes.ts:130`). No overlap with another freeze (`D/freezes.ts:137-139`). Binding pushed out (`A/subscriptions.ts:145-154`). Access continues for `access_grace_hours` (`D/access-rules.ts:101-105`). Email queued (`A/subscriptions.ts:165-185`) | O S F → O S F (`subscriptions.write`, `A/subscriptions.ts:87`, `S:79`) |
| 6 | End a freeze (Do) | `cancelFreeze()` (`A/subscriptions.ts:194`); no domain function | freeze* (the UI passes the one active today, `T/members/[memberId]/page.tsx:296-300`) | Refused once the freeze has finished (`A/subscriptions.ts:205-207`). Deletes the freeze row (`A/subscriptions.ts:209-212`); the binding extension is not taken back. The action accepts a future freeze; the UI offers only the current one. Access returns after the night's sync (`A/subscriptions.ts:223`) | O S F → O S F (`A/subscriptions.ts:204`) |
| 7 | Change plan (Do) | `changePlan()` (`A/subscriptions.ts:226`); `canChangePlan()` (`D/subscriptions.ts:75`), `proratePlanChange()` (`D/proration.ts:88`) | subscription*; new plan* (active plans other than the current, `actions-panel.tsx:170-177`) | Binding blocks a downgrade only, never an upgrade (`D/subscriptions.ts:84-87`, `G:90-91`). Also refused: ended, already on the plan, different currency (`D/subscriptions.ts:81-83`). Takes effect today (`A/subscriptions.ts:255-261`). A target plan with binding months starts a new binding period (`A/subscriptions.ts:265-271`). Credit: see discrepancy 9 | O S F → O S F (`A/subscriptions.ts:230`) |
| 8 | Cancel a membership (Do) | `cancelSubscription()` (`A/subscriptions.ts:295`); `planCancellation()` (`D/cancellation.ts:53`) | subscription*; reason* (moving, too expensive, not using, other gym, health, other, `actions-panel.tsx:31-38`; the action takes any string) | `notice_period_days` (`D/cancellation.ts:59`). Binding: ends on the later of notice end and binding (`D/cancellation.ts:60-62`). `bill_to_end_of_period` rounds up to month end (`D/cancellation.ts:63`). Refused when notice is already given (`A/subscriptions.ts:303-305`). Email queued (`A/subscriptions.ts:338-353`) | O S F → O S F (`A/subscriptions.ts:302`) |
| 9 | Withdraw a cancellation (Do) | `withdrawCancellation()` (`A/subscriptions.ts:366`); the rule is inline, `canWithdrawCancellation()` (`D/cancellation.ts:106`) has no caller | subscription* | Notice must have been given (`A/subscriptions.ts:371-373`). Not after `ends_on` (`A/subscriptions.ts:374-376`) | O S F → O S F (`A/subscriptions.ts:370`) |
| 10 | Set a member's status (Do) | `setMemberStatus()` (`A/subscriptions.ts:402`); no domain function | member*; status*: `active` or `blocked` only (`A/subscriptions.ts:404`); `former` cannot be set. On screen: Block card, Unblock member (`actions-panel.tsx:238-246`) | The door follows after the night's sync (`A/subscriptions.ts:431`). A blocked member cannot be booked (`A/bookings.ts:65`) and is denied `member_blocked` (`D/access-rules.ts:79`) | O S F → O S F (`members.write`, `A/subscriptions.ts:407`). The buttons render only with `subscriptions.write` and a subscription (`T/members/[memberId]/page.tsx:148,280`) |

### Classes

| # | Catalogue intent | Carried out by | Real fields | Limited by | Roles: ticket → code |
|---|---|---|---|---|---|
| 11 | Class schedule (Know) | `T/classes/page.tsx:63-67` → `listClasses`, `bookingCounts` | day (default today, `T/classes/page.tsx:58-59`); site (default the first site, `T/classes/page.tsx:54`); one site at a time | None | O S F → O S F, no permission at all (`T/layout.tsx:22`) |
| 12 | Who is on a class (Know) | `T/classes/[classId]/page.tsx:56-94`; `freeSpots()`, `waitlist()` (`D/waitlist.ts:47,41`) | class* | None | O S F → O S F, no permission |
| 13 | Book a member on a class (Do) | `bookClass()` (`A/bookings.ts:52`); `placeBooking()` (`D/waitlist.ts:52`). **No tenant-surface caller**: the only one is the member app (`src/app/(member)/me/book-button.tsx:66`) | class*, member* | Full class → waitlist with a position (`D/waitlist.ts:56-57`, `A/bookings.ts:129`). Also refused: cancelled class (`A/bookings.ts:58`), class already started (`A/bookings.ts:59-61`), blocked member (`A/bookings.ts:65`), already booked (`A/bookings.ts:67-71`). Email queued (`A/bookings.ts:101-120`) | O S F → O S F by the action: `members.write`, not `classes.write` (`A/bookings.ts:49`). No screen |
| 14 | Cancel a booking (Do) | `cancelBooking()` (`A/bookings.ts:133`); `renumberWaitlist()` (`D/waitlist.ts:61`). **No tenant-surface caller** (`src/app/(member)/me/book-button.tsx:54`) | booking* (the action takes a booking id, not member and class) | Refused once the class has started (`A/bookings.ts:146-148`). The freed spot is filled when the promotion job next runs (`A/bookings.ts:174`), and only with `flag_waitlist_auto_promote` on (`src/jobs/waitlist-promote.ts:52`) | O S F → O S F by the action (`A/bookings.ts:142`). No screen |
| 15 | Mark attendance (Do) | `markAttendance()` (`A/bookings.ts:178`); no domain function | booking*; `attended` or `no_show`* (`A/bookings.ts:180`) | Screen only, not the action: after the class has started (`T/classes/[classId]/roster-actions.tsx:24-26`), not on a cancelled class, and only for booked, attended or no-show bookings (`T/classes/[classId]/page.tsx:223-225`). The action checks only that the booking exists (`A/bookings.ts:185-190`). Can be re-marked | O S → O S (`classes.write`, `A/bookings.ts:183`, `S:80`) |

### Payments

| # | Catalogue intent | Carried out by | Real fields | Limited by | Roles: ticket → code |
|---|---|---|---|---|---|
| 16 | Who is in dunning (Know) | `openDunning()` (`R/payments.ts:377`), on Overview (`T/page.tsx:84-86`) and Payments (`T/payments/page.tsx:89-98`) | `q` (member search, same rule as row 2), `status` (`retrying`, `abandoned`, `R/payments.ts:189`), `reason` (failure code), `site` (`T/_dunning/filter.ts:33-43`, `R/payments.ts:301-308`) | Unknown values are ignored, not an empty list (`R/payments.ts:298-308`). Overview: 8 newest, or 50 when filtered (`T/page.tsx:85`) | O S F → O S F (`dunning.read`, `S:83`). F has it on Overview only; the Payments page needs `payments.read` (`T/payments/page.tsx:75`) |
| 17 | Latest and next payment run (Know) | `lastCompletedRun`, `getRunForPeriod`, `periodForRunDay`, `runDayFor` (`T/payments/page.tsx:85,109-113`; `T/page.tsx:69-78`) | none | None | O S → O S (`payments.read`, `S:81`) |
| 18 | What happened in a payment run (Know) | `T/payments/[runId]/page.tsx:68-106`; `failureBreakdown()` (`R/payments.ts:98`) | run* (by id; a period is reached through the run list, `T/payments/page.tsx:231`) | Lists only charges that did not succeed, at most 200 (`T/payments/[runId]/page.tsx:104-105`) | O S → O S (`T/payments/[runId]/page.tsx:59`) |
| 19 | Run payments now (Do) | `runPaymentsNow()` (`A/payments.ts:19`) → `paymentRunJob` (`src/jobs/payment-run.ts:73`) | none; the period comes from `periodForRunDay(today)` (`src/jobs/payment-run.ts:59-62`) | Charges only when that period has no completed run and its run day has come; otherwise it only works through due retries (`src/jobs/payment-run.ts:89-110`). A half-finished run is discarded and redone (`src/jobs/payment-run.ts:97-103`). Two-step confirm on screen (`T/payments/run-button.tsx:26-51`) | O → O (`payments.run`, `A/payments.ts:21`, `S:84`) |

### Access

| # | Catalogue intent | Carried out by | Real fields | Limited by | Roles: ticket → code |
|---|---|---|---|---|---|
| 20 | Can this member get in, and if not why (Know) | `evaluateAccess()` (`D/access-rules.ts:73`), called for the member's home site, now (`T/members/[memberId]/page.tsx:128-146`) | member* | `access_grace_hours` (`D/access-rules.ts:90-92`). Reasons: `D/access-rules.ts:28-37`. Answers for the home site only. See discrepancy 10 | O S F → O S F |
| 21 | Is a door out of date (Know) | `syncLagBySite()` (`X/reports.ts:374`, `T/access/page.tsx:56`) | none: every site is listed; the site filter applies to the event log only (`T/access/page.tsx:58`) | Stale means no successful sync in 48 hours, a constant in the page, not a setting (`T/access/page.tsx:64-67`, `T/page.tsx:110-112`) | O S F → O S F (`access.read`, `S:89`; nav only) |
| 22 | Recent door events (Know) | `listAccessEvents()` (`R/access.ts:6`, `T/access/page.tsx:58`) | site; result: `granted` or `denied` (`T/access/page.tsx:70-75,224-236`) | The 120 newest are read, then filtered by result (`T/access/page.tsx:58,70-75`) | O S F → O S F |

### Reports

| # | Catalogue intent | Carried out by | Real fields | Limited by | Roles: ticket → code |
|---|---|---|---|---|---|
| 23 | Revenue collected (Know) | `revenueByPeriod()` (`X/reports.ts:63`, `T/reports/page.tsx:96`) | none: always the last 18 periods; the window selector does not apply | | O S → O S (`reports.read`, `S:85`). O and S also see 12 periods on Overview and Payments under `payments.read` (`T/page.tsx:68,186`) |
| 24 | Churn, and why members leave (Know) | `churnByWeek()`, `churnWithPaymentLag()` (`X/reports.ts:128,212`, `T/reports/page.tsx:77-95`) | window: 30, 90, 180 or 365 days (`T/reports/page.tsx:51,72-73`) | The detail can time out after 20 s and falls back to the weekly roll-up (`X/reports.ts:161`, `T/reports/page.tsx:81-95`) | O S → O S |
| 25 | Failed payments by reason (Know) | `failedPaymentsByCode()` (`X/reports.ts:94`, `T/reports/page.tsx:97`) | none: always the last six periods | | O S → O S |
| 26 | Class fill by site (Know) | `classFillBySite()` (`X/reports.ts:270`, `T/reports/page.tsx:98`) | window (as row 24); no site field, every site is a row | | O S → **O S F**: the same report, 30 days, is on Overview and Classes with no permission (`T/page.tsx:99,307-334`, `T/classes/page.tsx:69,218-260`) |
| 27 | Export a report as a file (Do) | `GET` in `T/reports/export/[report]/route.ts:28` | report*: churn, revenue, failed-payments, classes, members (`route.ts:20`); `days` 7 to 730, default 90, used by churn, classes and members only (`route.ts:49-51`); revenue is always 24 periods, failed payments 12 (`route.ts:126,148-151`) | CSV only. Records `report.exported` (`route.ts:71-77`). 504 on timeout (`route.ts:65-68`) | O S → O S (`reports.export`, `route.ts:42`, `S:86`) |

### Settings

| # | Catalogue intent | Carried out by | Real fields | Limited by | Roles: ticket → code |
|---|---|---|---|---|---|
| 28 | Show a setting (Know) | `getSettings()` (`R/tenants.ts:41`) → `readSettings()` (`D/tenant-settings.ts:92`); `T/settings/page.tsx:54,91-132` | which setting | Six numeric settings and four flags are shown. `bill_to_end_of_period` and `invoice_currency` exist (`D/tenant-settings.ts:20,24`) and are on no screen | O S → O S (`settings.read`, `T/settings/page.tsx:44`). F is shown the notice period and the freeze limit on the member page and the grace hours on Access (`actions-panel.tsx:119,210`, `T/access/page.tsx:81`) |
| 29 | Change a setting (Change) | `setNumericSetting()` (`A/settings.ts:37`) | setting*: `retry_attempts` 0-6, `retry_interval_days` 1-30, `notice_period_days` 0-180, `access_grace_hours` 0-168, `max_freeze_months` 1-12, `max_freeze_months_per_year` 1-12; whole-number value* (`A/settings.ts:28-35,49-53`) | The bounds above. Any other key is refused (`A/settings.ts:43-47`). Records `settings.changed` with the previous value (`A/settings.ts:60-66`). Nothing counts the members affected | O → O (`settings.write`, `A/settings.ts:39`, `S:88`) |
| 30 | Turn a feature on or off (Change) | `setFlag()` (`A/settings.ts:96`) | flag*: `member_app`, `new_reports`, `self_serve_freeze`, `waitlist_auto_promote` (`D/tenant-settings.ts:48-53`); on or off* | Only `self_serve_freeze` and `waitlist_auto_promote` are read anywhere (`A/subscriptions.ts:82`, `src/jobs/waitlist-promote.ts:52`); `member_app` and `new_reports` gate nothing in `src/` | O → O (`A/settings.ts:98`) |
| 31 | Integration state and notification log (Know) | Notification log: `listOutbox()` (`R/observability.ts:186`, `T/settings/page.tsx:87,345-380`). Integration state: fixed text, no function (`T/settings/page.tsx:282-341`) | none | Log: the 25 newest (`T/settings/page.tsx:87`) | O S → O S (`settings.read`) |

## Discrepancies

### Intents with nothing behind them on the tenant surface

1. **Book a member on a class** (row 13) and **Cancel a booking** (row 14): the
   server actions allow staff, but no tenant page calls them. The roster has
   attendance buttons only (`T/classes/[classId]/roster-actions.tsx:10`). The
   ticket's non-goal "an intent can only do what staff can already do on a
   page today" excludes both as written.
2. **Integration state** (row 31): every badge is a literal in the page
   (`T/settings/page.tsx:302,314,322,329,336`).
3. **"The card says how many are affected"** (row 29): no function counts
   members affected by a setting.

### Roles

4. **Class fill by site** (row 26): ticket O S; front desk sees it on Overview
   and Classes.
5. Every other Roles cell matches `PERMISSIONS`. Three qualifiers the column
   hides: front desk reaches dunning on Overview only (row 16); booking is
   guarded by `members.write`, not `classes.write` (rows 13-14); Block and
   Unblock need `members.write` in the action but `subscriptions.write` to be
   shown (row 10).
6. The column has no Beefcake staff (read-only under impersonation) and
   assumes nothing about sites; the code scopes no role to a site.

### Required fields

7. **Registration** (row 4). The ticket guesses name, home site and plan
   required, phone and birth year optional. Code: name, **email**, home site
   and plan are required; phone is optional; birth year is not validated but
   the column is NOT NULL and the form always sends a number, so it is a
   defaulted field, not an optional one. "Issue a card" defaults to on.
8. **Freeze** (row 5) has a fourth field the ticket omits: the start date.
   **Cancel a booking** takes a booking, **End a freeze** a freeze, not a
   member. **Set a member's status** has two values only.

### Rules wrong or missing in "Limited by"

9. **Change plan: "a cheaper plan gives credit, not a refund".** ADR-0004 says
   the payment run applies outstanding credit
   (`docs/adr/0004-no-outbound-refunds.md:17-23`). The action computes the net
   and puts it in the message and the event (`A/subscriptions.ts:256-291`);
   nothing stores it and no job reads it: "credit" occurs in `src/` only in
   `A/subscriptions.ts` and `D/proration.ts`. Also missing: binding blocks
   downgrades only; currency, same-plan and ended refusals; the new binding
   period.
10. **Access grace: code and glossary disagree.** The glossary says no grace
    after `ends_on`, ever (`G:106,245,257-259`); `evaluateAccess()` grants
    `grace` for `access_grace_hours` after `ends_on`
    (`D/access-rules.ts:94-99`), and `D/cancellation.ts:15-16` sides with the
    glossary. Row 20's answer depends on which is right.
11. **Freeze**: the ticket has the two limits. Missing: not in the past, no
    overlap, whole months, binding pushed out, grace hours.
12. **Cancel**: missing `bill_to_end_of_period` and "notice already given".
    Binding does not block a cancellation; it moves the end date.
13. **Withdraw**: missing "notice must have been given".
14. **Book**: missing cancelled class, started class, blocked member, already
    booked.
15. **Mark attendance**: the ticket lists no rule; the three that exist are in
    the page, not the action.
16. **Run payments now**: "cannot be taken back" is right (no refunds,
    ADR-0004), but the run is idempotent per period and often only retries.
17. **Change a setting**: missing the bounds per key. Two settings
    (`bill_to_end_of_period`, `invoice_currency`) cannot be changed by any
    tenant action.
18. **Register**: the "limited by" cell is not a rule. Missing: unique email,
    starts today, pro-rated first period, binding from the plan.
19. **Reports**: Revenue and Failed payments take no period; Class fill takes
    no site; Sync state takes no site.

### Functions on the tenant surface the catalogue misses

20. Put a setting back to the platform default: `clearSetting()`
    (`A/settings.ts:73`, `T/settings/settings-form.tsx:80-88`), owner.
21. A member's payment history and latest receipt
    (`T/members/[memberId]/page.tsx:88-99,314-365`).
22. A member's access log (`T/members/[memberId]/page.tsx:101,367-401`).
23. A member's recent bookings with waitlist position
    (`T/members/[memberId]/page.tsx:104-123,405-452`).
24. A member's freeze history (`T/members/[memberId]/page.tsx:229-277`) and
    the payment-outstanding callout (`T/members/[memberId]/page.tsx:174-182`).
25. Membership counts: active, frozen, notice given, joined and left
    (`T/members/page.tsx:75,96-109`), and the Members export
    (`T/reports/export/[report]/route.ts:161-175`).
26. Health score and its inputs (`T/page.tsx:101,163-170`,
    `T/reports/page.tsx:99,325`), `reports.read`.
27. The payment run list and the outstanding amount
    (`T/payments/page.tsx:84,117,154-159,231`).
28. Why people are turned away, and check-ins by site
    (`T/access/page.tsx:57-59,158,187`).
29. Sites, plans and staff lists, and the retry schedule preview
    (`T/settings/page.tsx:157-167,187,220,257`).
30. Who on a waitlist holds a clashing class
    (`T/classes/[classId]/page.tsx:97-139,263`).
31. Find a member by site (row 2) and dunning by search and failure code
    (row 16) are fields the catalogue misses on intents it has.

Not product: the persona switcher (`A/session.ts:1-5`). `statusOf()` is an
exported action with no caller (`A/subscriptions.ts:437`).

### Names that depart from the glossary

| Catalogue says | Glossary says | Where |
|---|---|---|
| Intent | Already taken: `subscriptions.status` holds the *intent* someone expressed | `G:81-82`, `D/subscriptions.ts:4-5,15` |
| membership (rows 3, 5, 8) | subscription on staff screens; membership is the member app's word | `G:290-292` |
| operator ("every member of the operator") | tenant in tickets, specs and code | `G:23-27` |
| door events, allowed or denied | access event; never "event" on screen; check-in when granted, denied when refused | `G:236,294-297` |
| a door out of date | sync lag, a stale allow-list, per site; the box is a controller | `G:67-69,261-264` |
| Cancel a membership, Withdraw a cancellation | cancellation is giving notice; on screen Give notice, Withdraw notice | `G:98-104`, `actions-panel.tsx:205,228` |
| Churn | keep cancellation and involuntary churn apart | `G:177-180` |
| Class fill | fill rate | `G:223` |
| Failed payments by reason | failure code | `G:157` |
| binding | binding period | `G:90` |
| freeze limits | no glossary term; the keys are `max_freeze_months`, `max_freeze_months_per_year` | `D/tenant-settings.ts:22-23` |
| feature | flag, in the code only | `D/tenant-settings.ts:48` |
| Set a member's status | blocked is the only state staff set | `G:249` |
| Register a new member | no glossary term; screen says New member, Sign up; event `member.created` | `T/members/new/form.tsx:141`, `A/subscriptions.ts:550` |
| End a freeze | no glossary term; screen says Remove freeze | `actions-panel.tsx:106` |
| card (the intent card) | collides with the access card staff issue and block | `T/members/new/form.tsx:136`, `actions-panel.tsx:237-244` |

## Seen on the way, not part of the question

- Unblocking a member records the event `member.created`
  (`A/subscriptions.ts:419`); the glossary says to add an action rather than
  repurpose one (`G:268-270`).
- `cancelBooking()` records `reason: 'front_desk'` whoever calls it
  (`A/bookings.ts:166`), and its only caller is the member app.
- Removing a freeze leaves the binding extension in place (row 6).

## Not established

- What a blank birth year does: the form would send `NaN`
  (`T/members/new/form.tsx:43`) to a NOT NULL integer column. Not run.
- Whether the credit of discrepancy 9 is applied anywhere outside `src/`
  (nothing in `src/` does); and which side of discrepancy 10 is intended.
- Whether booking at the desk (rows 13-14) was removed or never built: git
  history was not read.
- The catalogue was read from the ticket description only; its comments and
  the linked proof of concept were not.
