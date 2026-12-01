import type { ViewEntry } from '../entry';

export const OVERVIEW_VIEW = {
  id: 'overview',
  name: 'Overview',
  description:
    'The gym’s overview, the start page: active members, the last payment run, cancellations, class fill and who is in dunning now. It is the first page staff see. Staff may write: sv "startsidan"; no "startsiden"; fi "etusivu"; da "forsiden"; en "home page".',
  path: '/app',
  area: 'Overview',
  permission: null,
} as const satisfies ViewEntry;
