# Dunning search

Staff search and filter the members whose charges are in open dunning, in the
"In dunning now" card on the overview. Owners carry on to Payments with the
same search and filters and page through the matches.

## Sub-features

- `dunning-search` searches by name or email and shows a count line.
- `dunning-filters` filters with status, reason and site chips, each showing
  its count.
- `dunning-clear` restores today's list when the search and filters are
  cleared.
- `dunning-continue` lets an owner carry the search and filters on to Payments,
  with paging.
- `dunning-link` shows the same search and filters from a pasted URL.

## How to get to it (user POV)

- Use the "In dunning now" card on Overview (`/app`).
- As owner or site manager, go to Payments (`/app/payments`). The front desk
  cannot reach it.

## Driving it with Playwright

Preconditions:

- Doctor exits 0 and a run is open.
- A member of Puls Träning has a charge in open dunning. `memberInOpenDunning()`
  in `tests/e2e/dunning-search-filters/dunning-search-filters.ts` finds one.

Steps:

- **Open the overview.** Sign in as `front_desk` at Puls Träning and go to
  `/app`. The section headed `In dunning now` is visible.
- **Search.** In that section, fill
  `getByRole('searchbox', { name: 'Search members in dunning' })` with the
  member's email and press Enter. The URL gains `?q=<email>`, the rows are only
  that member's charges, and the count line reads
  `<n> matching charge(s) · 1 member`.
- **Clear.** Search for someone not in dunning (`zz-not-a-member`). The card
  says `No one matching "zz-not-a-member" is in dunning now.` and offers
  `Clear search and filters`. Choose it: the URL is `/app` again, today's list
  returns and the search box is empty.
- **Continue.** As the owner, follow the card on to Payments. The same
  `q=`/filter parameters apply and the list pages.
- **Front desk refused.** As front desk, go to `/app/payments`. The page
  refuses, and the nav has no Payments.
- **Proof.** Take screenshots of the card before and after the search, of the
  URL and of Payments. Attach the member's `charges` rows from `withDb`.

## Gotchas

- Searching is read-only, so no cleanup is needed.
- A member who is not in open dunning gives "no match" without suggesting they
  paid (AS-3). Do not count that as a failure.
- On the overview, `Clear search and filters` appears only when nothing
  matches. With matches, there is no clear control on the card.
- A filter with more than 50 matches shows the first 50 and says how many there
  are.
- Use the helpers in `dunning-search-filters.ts` (`dunningCard`,
  `searchDunning` and `dunningCountLine`) rather than new selectors.
