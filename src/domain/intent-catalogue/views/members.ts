import type { ViewEntry } from '../entry';

export const MEMBERS_VIEW = {
  id: 'members',
  name: 'Members',
  description:
    'The list of the gym’s members, searched by name, email, phone or card, with how many are active, frozen or under notice. Each row opens one member’s page. Staff may write: sv "alla medlemmar"; no "alle medlemmer"; fi "kaikki jäsenet"; da "alle medlemmer"; en "all members".',
  path: '/app/members',
  area: 'Members',
  permission: 'members.read',
  memberSearch: 'q',
} as const satisfies ViewEntry;
