import type { ViewEntry } from '../entry';

export const CLASS_VIEW = {
  id: 'class',
  name: 'Class',
  description:
    'One class: its roster of who is booked and its waitlist.',
  path: '/app/classes/[classId]',
  area: 'Classes',
  permission: null,
} as const satisfies ViewEntry;
