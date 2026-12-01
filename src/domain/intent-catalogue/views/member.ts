import type { ViewEntry } from '../entry';

export const MEMBER_VIEW = {
  id: 'member',
  name: 'Member',
  description:
    'One member’s page: their subscription, freezes, payment history, access log and recent bookings. Staff may write: "gå till profilen", "gå til profilen", "avaa jäsensivu", "åbn medlemssiden", "go to the member’s profile", "open the member page".',
  path: '/app/members/[memberId]',
  area: 'Members',
  permission: 'members.read',
} as const satisfies ViewEntry;
