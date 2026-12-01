import type { ViewEntry } from '../entry';

export const CLASSES_VIEW = {
  id: 'classes',
  name: 'Classes',
  description:
    'The class schedule: the gym’s classes by day and site, places booked, waitlists and class fill.',
  path: '/app/classes',
  area: 'Classes',
  permission: null,
} as const satisfies ViewEntry;
