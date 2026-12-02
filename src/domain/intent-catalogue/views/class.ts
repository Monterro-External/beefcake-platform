import type { ViewEntry } from '../entry';

export const CLASS_VIEW = {
  id: 'class',
  name: 'Class',
  description:
    'One class: its roster of who is booked and its waitlist. Staff open it from the class schedule. Staff may write: sv "vilka som är bokade"; no "hvem som er påmeldt"; fi "ketkä ovat varanneet"; da "hvem der er tilmeldt"; en "who\'s booked".',
  path: '/app/classes/[classId]',
  area: 'Classes',
  permission: null,
} as const satisfies ViewEntry;
