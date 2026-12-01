# BCPLA-53 planner brief: errors over time on the internal admin Errors page

Snapshot for the Playwright planner. The Spec on the Linear issue is the source;
recheck it before planning and refresh this file if its scenarios changed.

## Outcome and destination

- **Outcome:** agreed Gherkin saved in the Spec, plus this handover copy.
- **Destination:** [Spec: errors over time on the internal admin Errors page](https://linear.app/monterro-demo/issue/BCPLA-53/spec-errors-over-time-on-the-internal-admin-errors-page) (BCPLA-53). Saved and read back on 2026-11-25.
- **Sources:** Product Ticket [BCPRO-156](https://linear.app/monterro-demo/issue/BCPRO-156) (AS-1 to AS-3); map [BCPLA-46](https://linear.app/monterro-demo/issue/BCPLA-46) and its resolutions on BCPLA-47 to BCPLA-52; prototype branch `prototype/errors-timeseries` (`/admin/errors?variant=A|B|C`).
- **Readiness:** ready for implementation. **Not** ready for the planner: the chart, choices and legend table don't exist yet, and the seed cannot show AS-2.

## Story and criteria

Beefcake staff see errors on the Errors page as a timeseries per module or per
tenant, so a rising error is visible without working it out by hand.

The criteria are FR-001 to FR-019 and §7 of the Spec, with their IDs unchanged.
Clarifications agreed on 2026-11-25 (§12 of the Spec):

- **C1** (FR-013) The seed's error history starts 40 weeks before the seeded day, so 1y shows "No recorded history" and 6m does not. An implementation task with a seed invariant.
- **C2** (FR-007, FR-011) Rank, and the legend's row order, is error count descending, then series name A to Z.
- **C3** (FR-007, FR-008) Platform takes one of the 8 lines and exists only when grouping by tenant. Grouped by module, an error without a tenant counts under its module.
- **C4** (FR-011, FR-012) Series combined into "All other" are listed in the legend but cannot be selected. "All other" itself has no legend row.
- **C5** (FR-018) A tenant with no errors in the range says "No errors at `<tenant>` in the last `<range>`"; with a module too, "No errors in `<module>` at `<tenant>` in the last `<range>`". `<range>` reads 24 hours, 7 days, 30 days, 26 weeks or 52 weeks. The filters stay selected and the tiles stay.
- **C6** (FR-011) The shape is as today: 1 tenant "One tenant", 2 to 4 "Several", 5 or more "Fleet wide".
- **C7** (§7 Security) Anyone who is not Beefcake staff sees today's "Beefcake staff only" notice.

**Terms** (`docs/domain-glossary.md`, Signals): *error*, *module*, *platform error*,
*recorded history*. Say *tenant*, never "operator".

## Gherkin (copied exactly from the Spec on BCPLA-53)

```gherkin
Feature: Errors over time on the internal admin Errors page

  # Covers: FR-001, FR-006, FR-010
  @BCPLA-53 @signals @happy
  Scenario: AS-1 A rise in one module is visible day by day from the default view
    Given `integrations/payment` had no errors on the five days before yesterday and had errors yesterday
    When Beefcake staff open the Errors page
    Then the chart shows the last 7 days with one line per module
    And the `integrations/payment` line is at zero for those five days and rises yesterday
    And the page has no "By module" or "By tenant and module" table

  # Covers: FR-013
  @BCPLA-53 @signals @error
  Scenario: AS-2 A range reaching before the first recorded error shows where recorded history begins
    Given the fleet's first recorded error is 40 weeks before today
    When Beefcake staff choose the range 1y on the Errors page
    Then the weeks before the first recorded error are marked "No recorded history"
    And those weeks show no error count

  # Covers: FR-002, FR-009, FR-011
  @BCPLA-53 @signals @regression
  Scenario: AS-3 Support sees whether one or several tenants have a module's errors and when each last occurred
    Given `app/receipts` has errors at Kraft Trening, Vestkyst Trening and Trening Grünerløkka in the last 30 days
    When Beefcake staff view the module `app/receipts` grouped by tenant over 1m
    Then the chart draws one line for each of those three tenants, labelled with the tenant's name
    And the legend lists each of those three tenants with its error count and last seen

  # Covers: FR-019
  @BCPLA-53 @signals @regression
  Scenario: AS-4 The summary tiles stay at 30 days whatever the range
    Given Beefcake staff are on the Errors page
    When Beefcake staff choose the range 1d
    Then the tile "Errors, 30 days" still shows the number of errors in the last 30 days
    And the tiles "Modules involved" and "Widest blast radius" show the same figures as before

  # Covers: FR-003, FR-013
  @BCPLA-53 @signals @happy
  Scenario: AS-5 The range 6m shows 26 weeks that start on Mondays
    Given today is a Wednesday
    When Beefcake staff choose the range 6m on the Errors page
    Then the chart shows 26 weeks, each starting on a Monday, the last being this week
    And no part of the chart is marked "No recorded history"

  # Covers: FR-004, FR-005
  @BCPLA-53 @signals @edge
  Scenario: AS-6 Today is marked as unfinished and the chart names Stockholm time
    Given `integrations/payment` has fewer errors so far today than it had yesterday
    When Beefcake staff open the Errors page
    Then today is marked "so far"
    And the chart says its days are in Stockholm time

  # Covers: FR-007, FR-011
  @BCPLA-53 @signals @edge
  Scenario: AS-7 More than 8 tenants are drawn as the top 8 and one line for all the others
    Given 12 tenants have errors in the last 52 weeks
    When Beefcake staff view errors grouped by tenant over 1y
    Then the chart draws the 8 tenants with the most errors and one line named "All other tenants"
    And the legend lists all 12 tenants, most errors first
    And the 4 tenants combined into "All other tenants" cannot be selected in the legend

  # Covers: FR-011
  @BCPLA-53 @signals @happy
  Scenario: AS-8 The legend shows each module's trend, count, tenants affected, shape and last seen
    Given `integrations/payment` has errors at 5 or more tenants in the last 7 days and `app/receipts` at 2 to 4
    When Beefcake staff open the Errors page
    Then the legend lists each module with its trend, error count, tenants affected and last seen
    And `integrations/payment` is marked "Fleet wide" and `app/receipts` is marked "Several"
    And each module's error count equals the sum of its days on the chart

  # Covers: FR-012
  @BCPLA-53 @signals @happy
  Scenario: AS-9 Selecting a series in the legend scales the chart to it and selecting it again brings back all series
    Given Beefcake staff are on the Errors page
    When Beefcake staff select `jobs/access-sync` in the legend
    Then the chart emphasises `jobs/access-sync` and its axis ends at that module's highest day
    When Beefcake staff select `jobs/access-sync` in the legend again
    Then the chart shows every module as before

  # Covers: FR-012
  @BCPLA-53 @signals @happy
  Scenario: AS-10 A series can be selected in the legend with the keyboard alone
    Given Beefcake staff are on the Errors page
    When Beefcake staff move to `jobs/access-sync` in the legend and select it using only the keyboard
    Then the chart emphasises `jobs/access-sync`

  # Covers: FR-014
  @BCPLA-53 @signals @happy
  Scenario: AS-11 Pointing at a day shows that day and each module's count in it
    Given Beefcake staff are on the Errors page
    When Beefcake staff point at yesterday on the chart
    Then the chart shows yesterday's date
    And it shows the number of errors each drawn module had yesterday

  # Covers: FR-002, FR-009
  @BCPLA-53 @signals @happy
  Scenario: AS-12 Filtering to one tenant counts only that tenant's errors
    Given Kraft Trening has errors in `app/receipts` and `integrations/payment` in the last 30 days
    When Beefcake staff filter the Errors page to Kraft Trening over 1m
    Then the chart draws one line for each module with errors at Kraft Trening
    And each module's error count in the legend is Kraft Trening's alone

  # Covers: FR-015
  @BCPLA-53 @signals @happy
  Scenario: AS-13 A pasted link opens the same view
    Given Beefcake staff view the module `app/receipts` grouped by tenant over 1m with Kraft Trening selected in the legend
    When a colleague on Beefcake staff opens the same address
    Then the colleague sees the same grouping, module, range and lines
    And Kraft Trening is selected in the legend

  # Covers: FR-016
  @BCPLA-53 @signals @error
  Scenario: AS-14 A link naming a tenant that does not exist says so and shows all tenants
    Given no tenant has the id "ten_notfound"
    When Beefcake staff open an Errors page link filtered to tenant "ten_notfound"
    Then the page says "Tenant not found, showing all tenants"
    And the chart shows the errors of all tenants

  # Covers: FR-017
  @BCPLA-53 @signals @edge
  Scenario: AS-15 A link with an unknown grouping and range opens the default view
    Given a link to the Errors page names the grouping "severity" and the range "2y"
    When Beefcake staff open that link
    Then the chart shows the last 7 days with one line per module
    And no notice is shown

  # Covers: FR-018
  @BCPLA-53 @signals @error
  Scenario: AS-16 A module with no errors in the range stays selected and the page says so
    Given no errors are recorded in `export/signals`
    When Beefcake staff open an Errors page link filtered to the module `export/signals`
    Then the page says "No errors in export/signals in the last 7 days"
    And the module `export/signals` is still selected

  # Covers: FR-018
  @BCPLA-53 @signals @error
  Scenario: AS-17 A tenant with no errors in the range stays selected and the page says so
    Given Fitness Nørrebro has no errors in the last 7 days
    When Beefcake staff filter the Errors page to Fitness Nørrebro
    Then the page says "No errors at Fitness Nørrebro in the last 7 days"
    And Fitness Nørrebro is still selected
    And the summary tiles are still shown

  # Covers: §7 Security
  @BCPLA-53 @signals @negative
  Scenario: AS-18 A tenant's owner cannot see the Errors page
    Given the owner of Puls Träning is signed in
    When the owner opens the Errors page
    Then the page says "Beefcake staff only"
    And no chart, legend or error count is shown
```

## Coverage

| Criterion | Browser scenarios | Lower-level obligation |
|---|---|---|
| FR-001 | AS-1 | none |
| FR-002 | AS-3, AS-12 | none |
| FR-003 | AS-1, AS-5 | unit: 24 hours (23 or 25 on a DST day), 7 and 30 days, 26 and 52 Monday weeks, month end, 29 February 2028 |
| FR-004 | AS-6 (the label) | unit: an error at 00:30 Helsinki time on 4 March counts on 3 March |
| FR-005 | AS-6 | component: no line is drawn into the "so far" period |
| FR-006 | AS-1 (`integrations/payment` is all `warn`) | repository: counts match a direct count of the rows; errors dated after now are excluded |
| FR-007 | AS-7 | unit: ties by name (C2); "All other modules" with more than 8 modules |
| FR-008 | none: the seed has no error without a tenant | unit: Platform takes one of the 8 lines, is never combined, and exists only by tenant (C3) |
| FR-009 | AS-3, AS-12, AS-13 | none |
| FR-010 | AS-1, AS-15 | none |
| FR-011 | AS-3, AS-7, AS-8 | component: each trend is drawn at its own scale; unit: "One tenant" at 1 tenant (C6) |
| FR-012 | AS-9, AS-10 | none |
| FR-013 | AS-2, AS-5 | unit: history starting mid-range; a tenant or module filter does not move it |
| FR-014 | AS-11 | none |
| FR-015 | AS-13 | none |
| FR-016 | AS-14 | none |
| FR-017 | AS-15 | unit: `focus` naming a series that isn't drawn is ignored |
| FR-018 | AS-16, AS-17 | unit: the wording for each range and for tenant plus module (C5) |
| FR-019 | AS-4, AS-17 | none |
| §7 Security | AS-18 | repository: the counts are an `AdminScope` read |
| §7 Performance | none | manual in review: the 1y fleet view within 1 s at 30x the seed (BCPLA-54) |
| §7 Interaction | AS-3 (line labels), AS-10 | component: contrast 4.5:1; a series is never identified by colour alone |

- **Excluded:** nothing.
- **Open red cards:** none. Outside the scenarios, the BCPRO-156 gate decision is pending and blocks the start of implementation (Spec §9).
- **Proposed mappings** for the existing sub-issues (not written to the tickets; they have no `Covers:` line today, so each shows every scenario and claims none):
  - BCPLA-54, Count errors per hour and series across the fleet: `Covers: none`
  - BCPLA-55, Roll hourly error counts into Stockholm periods: `Covers: none`
  - BCPLA-56, Add eight series colours to the design tokens: `Covers: none`
  - BCPLA-57, Line chart component: `Covers: none`
  - BCPLA-58, Errors page: `Covers: AS-1, AS-3, AS-4, AS-5, AS-6, AS-7, AS-8, AS-9, AS-10, AS-11, AS-12, AS-13, AS-14, AS-15, AS-16, AS-17, AS-18`
  - **Unmapped: AS-2.** It needs C1, the seed's error history starting 40 weeks before the seeded day, and no ticket holds that. Leave it to `/to-tickets BCPLA-53`.

## Environment

| Item | State | Evidence |
|---|---|---|
| App | Missing for this feature | `playwright.config.ts`: the run starts its own server on `http://127.0.0.1:3100` (`npm run dev -- --port 3100`) and never reuses one. `src/app/(admin)/admin/errors/page.tsx` on `origin/develop` (553df63) still renders the two tables: no chart, choices or legend table. They exist only on the throwaway prototype branch. Not opened in a browser, as there is nothing to check. |
| Accounts | Verified | `beefcakeStaff()` and `signIn` in `tests/e2e/helpers.ts`; the seed has 4 `beefcake_admin` users. `personaFor('owner', 'Puls Träning')` for AS-18. Personas are cookie-based; no saved authentication state. |
| Data | Verified, except AS-2 | `npm run db:reset -- --scale small` (seeded day 2026-08-26, a Wednesday): 749 errors, 12 tenants, 3 modules, none without a tenant. `integrations/payment` has 0 errors on 20 to 24 August, 31 on 25 August and 13 on 26 August in Stockholm days (AS-1, AS-6), at 7 tenants in the last 7 days; `app/receipts` at 3 (AS-8). Fitness Nørrebro's last error is 2025-12-25 (AS-17). Read against the shared checkout's database, seeded before the two-line change to `src/db/seed/write-activity.ts` on `develop`; re-check after a reset. Every scenario is read-only. Look names and counts up with `withDb`, in Stockholm days, counting only errors at or before now: the pinned clock is the seeded day plus the real time of day, so today's count depends on when the test runs. |
| Data for AS-2 | Missing | Every scale seeds 18 months of errors (`historyMonths: 18` in `src/db/seed/blueprint.ts`; first error 2025-02-25) and the longest range is 52 weeks, so "No recorded history" never shows. Needs C1 in `src/db/seed/write-activity.ts`, with an invariant in `tests/unit/seed.test.ts`. |
| Outside services | Not applicable | The page only reads `errors` and `tenants`. |
| Seed test | Verified | `tests/e2e/seed.spec.ts`: the front desk at Puls Träning with `/app` open. Every scenario here signs in itself, as Beefcake staff or as the owner, and opens `/admin/errors`. |

**Planner blockers:** the feature's screens aren't built, and the seed change for
AS-2 has no ticket. Run the planner once both have landed and the page runs locally.

## CI evidence contract

From `docs/testing/pr-evidence.md`, `docs/test-tags.md` and `.github/scripts/bdd-pr-comment.cjs`:

- **Where CI reads the Gherkin:** the ```` ```gherkin ```` block on the Spec issue, BCPLA-53, which is where it is saved. CI parses it with `parseGherkin()`; `npm run spec:check -- specs/BCPLA-53-brief.md` passes on this copy.
- **Matching:** a test's title must equal the full scenario name, ID included (for example `AS-1 A rise in one module is visible day by day from the default view`), and the test must be tagged `@BCPLA-53`.
- **File layout:** one test per scenario in `tests/e2e/<feature>/<scenario-name>.spec.ts`. Each file starts with `// spec: specs/<feature>.md`, the plan the planner writes.
- **Tags:** the describe is tagged `@acceptance` and `@signals` (a new area, added to `docs/test-tags.md` with this brief); the test is tagged with its type (`@happy`, `@edge`, `@error`, `@negative` or `@regression`) and `@BCPLA-53`.
- **Recording:** `test.use(recordEvidence)` from `tests/e2e/evidence.ts` records video and trace. Each Given/When/Then/And line is a named `test.step`, copied word for word. Use one page per scenario; in AS-13 the colleague opens the address in the same page.
- **Run:** Chromium only, one worker.
- **Claiming:** tickets claim scenarios with a `Covers: AS-n` line. A claimed scenario without a passing recorded test fails the check.

## Planner request (for later: blocked until the page is built and the seed shows AS-2)

```text
Create a test plan for BCPLA-53 from specs/BCPLA-53-brief.md, using tests/e2e/seed.spec.ts.
Recheck the Spec on https://linear.app/monterro-demo/issue/BCPLA-53 and refresh the brief if its
scenarios changed. Other source tickets are supporting context.
Plan one test per approved browser scenario. Its title must equal the full
scenario name, including the ID. Preserve its tags.
Copy each Given/When/Then/And/But line word for word as a named test step;
describe executable UI actions underneath it without changing the expectation.
Use user-facing locators and web-first assertions. Follow the environment and
CI evidence contract in the brief, including recording and runner requirements.
Keep tests independent and use the project's fakes or mocks.
List newly discovered requirement gaps separately for a product decision.
```
