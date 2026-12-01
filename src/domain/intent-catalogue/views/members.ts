import type { ViewEntry } from '../entry';

export const MEMBERS_VIEW = {
  id: 'members',
  name: 'Members',
  description:
    'The list of the gym’s members, searched by name, email, phone or card, with how many are active, frozen or under notice. Staff may write: "visa alla medlemmar", "vis alle medlemmer", "näytä kaikki jäsenet", "vis alle medlemmer", "show all members", "open the member list".',
  path: '/app/members',
  area: 'Members',
  permission: 'members.read',
  memberSearch: 'q',
} as const satisfies ViewEntry;
