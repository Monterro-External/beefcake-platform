import type { ViewEntry } from '../entry';

export const ACCESS_VIEW = {
  id: 'access',
  name: 'Access',
  description:
    'Door access: check-ins and denied entries per site, and whether each site’s door controller is in sync. Staff may write: "öppna dörrloggen", "åpne dørloggen", "avaa ovilokit", "åbn dørloggen", "open the door log", "show check-ins today".',
  path: '/app/access',
  area: 'Access',
  permission: 'access.read',
} as const satisfies ViewEntry;
