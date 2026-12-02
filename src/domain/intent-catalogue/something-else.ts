import type { CatalogueEntry } from './entry';

/**
 * Something else: the catalogue's catch-all, always its last entry. When it
 * wins, no intent card opens. It has no view: the view question (BCPLA-112)
 * decides whether a view link is offered.
 */
export const SOMETHING_ELSE = {
  id: 'something-else',
  name: 'Something else',
  description:
    'Any other task in the gym’s staff system: a task that none of the other entries is. Opening a page is one, such as the door log, the reports or the check-ins. Staff may write: sv "dörrloggen", "rapporterna", "incheckningar"; no "dørloggen", "rapportene", "innsjekkinger"; fi "ovilokit", "raportit", "sisäänkirjautumiset"; da "dørloggen", "rapporterne", "check-ins"; en "door log", "reports", "check-ins".',
} as const satisfies CatalogueEntry;
