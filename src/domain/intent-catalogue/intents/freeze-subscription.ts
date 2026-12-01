import { FREEZE_REASONS } from '../../freezes';
import { type IntentDescription, INTENT_ROLES } from '../entry';

export const FREEZE_SUBSCRIPTION = {
  id: 'freeze-subscription',
  name: 'Freeze a subscription',
  description:
    'Staff want to freeze a member’s subscription: pause it for a whole number of months, for example for travel, an injury, parental leave or work. A frozen subscription is not billed and its binding period is pushed out. Staff may write: sv "frys", "uppehåll", "skada"; no "frys", "pause", "skade"; fi "jäädytä", "tauko", "loukkaantuminen"; da "frys", "pause", "skade"; en "freeze", "on hold", "injury".',
  view: 'member',
  area: 'Members',
  kind: 'do',
  roles: INTENT_ROLES,
  fields: [
    {
      id: 'member',
      label: 'Member',
      kind: 'member',
      required: true,
      mentioned: 'Does the text name the member whose subscription is to be frozen?',
    },
    {
      id: 'startsOn',
      label: 'Start date',
      kind: 'date',
      required: true,
      defaultsTo: 'today',
      mentioned: 'Does the text give the date the freeze starts?',
    },
    {
      id: 'months',
      label: 'Length',
      kind: 'number',
      required: true,
      mentioned: 'Does the text say how long the freeze is, as a number of months?',
      min: 1,
      max: 12,
      unit: { one: 'month', other: 'months' },
    },
    {
      id: 'reason',
      label: 'Reason',
      kind: 'choice',
      required: true,
      mentioned: 'Does the text say why the member wants the freeze?',
      // The same values the member page's freeze form saves.
      options: FREEZE_REASONS,
    },
  ],
} as const satisfies IntentDescription;
