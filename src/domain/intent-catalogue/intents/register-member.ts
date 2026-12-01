import { type IntentDescription, INTENT_ROLES } from '../entry';

export const REGISTER_MEMBER = {
  id: 'register-member',
  name: 'Register a new member',
  description:
    'Staff want to register a new member: sign up somebody who is joining the gym today, with their name, email address, home site and plan. The person is not a member yet. Staff may write: sv "registrera", "ny medlem", "skriv in"; no "registrer", "nytt medlem", "meld inn"; fi "rekisteröi", "uusi jäsen", "uudeksi jäseneksi"; da "opret", "nyt medlem", "indmeld"; en "register", "new member", "sign up", "enrol". Not this task: Give notice on a subscription.',
  view: 'new-member',
  area: 'Members',
  kind: 'do',
  roles: INTENT_ROLES,
  fields: [
    {
      id: 'name',
      label: 'Name',
      kind: 'text',
      required: true,
      detail: 'name',
      reads: 'the full name of the person who is joining, exactly as written',
    },
    { id: 'email', label: 'Email', kind: 'text', required: true, detail: 'email', reads: 'an email address' },
    {
      id: 'site',
      label: 'Home site',
      kind: 'choice',
      required: true,
      mentioned: 'Does the text name the site the new member will train at?',
      options: [],
      optionsFrom: 'sites',
    },
    {
      id: 'plan',
      label: 'Plan',
      kind: 'choice',
      required: true,
      mentioned: 'Does the text name the plan the new member is joining on?',
      options: [],
      optionsFrom: 'plans',
    },
    { id: 'phone', label: 'Phone', kind: 'text', required: false, more: true, detail: 'phone', reads: 'a phone number' },
    {
      id: 'birthYear',
      label: 'Birth year',
      kind: 'number',
      required: false,
      more: true,
      mentioned: 'Does the text give the year the new member was born?',
      min: 1900,
      max: 2100,
      // The registration form's own prefill.
      defaultsTo: { yearsBeforeToday: 32 },
    },
    { id: 'issueCard', label: 'Issue an access card', kind: 'on_off', required: false, more: true, defaultsTo: true },
  ],
} as const satisfies IntentDescription;
