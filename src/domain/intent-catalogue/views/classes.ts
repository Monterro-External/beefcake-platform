import type { ViewEntry } from '../entry';

export const CLASSES_VIEW = {
  id: 'classes',
  name: 'Classes',
  description:
    'The class schedule: the gym’s classes by day and site, places booked, waitlists and class fill. Each class opens its roster. Staff may write: sv "schemat"; no "timeplanen"; fi "aikataulu"; da "holdskema"; en "timetable".',
  path: '/app/classes',
  area: 'Classes',
  permission: null,
} as const satisfies ViewEntry;
