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
    'Any other task in the gym’s staff system: a task that none of the other entries is.',
} as const satisfies CatalogueEntry;
