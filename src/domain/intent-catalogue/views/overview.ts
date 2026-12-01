import type { ViewEntry } from '../entry';

export const OVERVIEW_VIEW = {
  id: 'overview',
  name: 'Overview',
  description:
    'The gym’s overview, the start page: active members, the last payment run, cancellations, class fill and who is in dunning now. Staff may write: "visa startsidan", "vis startsiden", "näytä etusivu", "vis forsiden", "show the home page", "go to the overview".',
  path: '/app',
  area: 'Overview',
  permission: null,
} as const satisfies ViewEntry;
