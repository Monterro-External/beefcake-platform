import type { ViewEntry } from '../entry';

export const ACCESS_VIEW = {
  id: 'access',
  name: 'Access',
  description:
    'Door access: check-ins and denied entries per site, and whether each site’s door controller is in sync. It shows what the doors did, site by site. Staff may write: sv "dörrloggen", "incheckningar"; no "dørloggen", "innsjekkinger"; fi "ovilokit", "sisäänkirjautumiset"; da "dørloggen", "check-ins"; en "door log", "check-ins".',
  path: '/app/access',
  area: 'Access',
  permission: 'access.read',
} as const satisfies ViewEntry;
