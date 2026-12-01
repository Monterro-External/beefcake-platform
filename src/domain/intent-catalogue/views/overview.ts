import type { ViewEntry } from '../entry';

export const OVERVIEW_VIEW = {
  id: 'overview',
  name: 'Overview',
  description:
    'The gym’s overview: active members, the last payment run, cancellations, class fill and who is in dunning now.',
  path: '/app',
  area: 'Overview',
  permission: null,
} as const satisfies ViewEntry;
