import type { ViewEntry } from '../entry';

export const MEMBER_VIEW = {
  id: 'member',
  name: 'Member',
  description:
    'One member’s page: their membership, freezes, payment history, access log and recent bookings.',
  path: '/app/members/[memberId]',
  area: 'Members',
  permission: 'members.read',
} as const satisfies ViewEntry;
