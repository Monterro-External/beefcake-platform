import type { ViewEntry } from '../entry';

export const CLASS_VIEW = {
  id: 'class',
  name: 'Class',
  description:
    'One class: its roster of who is booked and its waitlist. Staff may write: "visa vilka som är bokade", "vis hvem som er påmeldt", "näytä ketkä ovat varanneet", "vis hvem der er tilmeldt", "show who’s booked", "open the roster".',
  path: '/app/classes/[classId]',
  area: 'Classes',
  permission: null,
} as const satisfies ViewEntry;
