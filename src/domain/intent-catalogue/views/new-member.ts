import type { ViewEntry } from '../entry';

export const NEW_MEMBER_VIEW = {
  id: 'new-member',
  name: 'New member',
  description:
    'The form that registers a new member joining today, with name, email, home site, plan and an access card. Staff may write: "gå till nyregistrering", "gå til innmelding", "avaa liittymislomake", "gå til indmelding", "go to sign-up", "open the new member form".',
  path: '/app/members/new',
  area: 'Members',
  permission: 'members.write',
} as const satisfies ViewEntry;
