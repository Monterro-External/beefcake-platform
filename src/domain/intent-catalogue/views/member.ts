import type { ViewEntry } from '../entry';

export const MEMBER_VIEW = {
  id: 'member',
  name: 'Member',
  description:
    'One member’s page: their subscription, freezes, payment history, access log and recent bookings. Staff open it from the Members list. Staff may write: sv "profil"; no "profilen"; fi "profiiliin"; da "profil"; en "profile".',
  path: '/app/members/[memberId]',
  area: 'Members',
  permission: 'members.read',
} as const satisfies ViewEntry;
