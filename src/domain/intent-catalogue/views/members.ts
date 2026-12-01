import type { ViewEntry } from '../entry';

export const MEMBERS_VIEW = {
  id: 'members',
  name: 'Members',
  description:
    'The list of the gym’s members: search them by name, email, phone or card, and see how many are active, frozen or under notice.',
  path: '/app/members',
  area: 'Members',
  permission: 'members.read',
} as const satisfies ViewEntry;
