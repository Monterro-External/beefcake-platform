import type { ViewEntry } from '../entry';

export const CLASSES_VIEW = {
  id: 'classes',
  name: 'Classes',
  description:
    'The class schedule: the gym’s classes by day and site, places booked, waitlists and class fill. Staff may write: "öppna schemat för veckan", "åpne timeplanen for uka", "avaa viikon ryhmäliikunta-aikataulu", "åbn ugens holdskema", "open this week’s timetable", "show the class schedule".',
  path: '/app/classes',
  area: 'Classes',
  permission: null,
} as const satisfies ViewEntry;
