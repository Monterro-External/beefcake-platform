/**
 * Simulated staff for the intent box, for the evals demo
 * (docs/runbooks/intent-evals-demo.md): asks through the running site's own
 * route, as front desk and owner of one tenant, and answers each intent card
 * the way staff would, so Langfuse gets what real use gives it: an
 * `intent.ask` trace per ask and the outcome scores on it.
 *
 *   npm run intent:traffic                     # Puls Träning, every phrase once
 *   npm run intent:traffic -- --tenant 'Kraft Trening' --times 2
 *
 * Each phrase knows what the staff member wanted. A right intent card is
 * confirmed (its usage event only: nothing is saved), a wrong one gets Wrong?,
 * and when nothing useful opened the page staff wanted is opened by hand, a
 * missed ask. The phrases are not in the phrase set, so the weekly reading can
 * turn the misses into new phrases.
 *
 * Local only: it refuses any site but localhost, and the personas need the
 * development persona switcher. It acknowledges the first-use notice for the
 * two personas through the repository, as pressing the notice's button would.
 */

import { closeConnection, connection } from '@/db/client';
import * as membersRepo from '@/db/repositories/members';
import { adminScope, tenantScope } from '@/db/repositories/scope';
import * as tenantsRepo from '@/db/repositories/tenants';
import * as usersRepo from '@/db/repositories/users';
import { INTENT_CATALOGUE, listViewOf, viewById } from '@/domain/intent-catalogue';

type Wanted = { readonly intent: string } | { readonly view: string } | { readonly nothing: true };

interface StaffPhrase {
  readonly role: 'front_desk' | 'owner';
  /** `{member}` is a member of the tenant, `{other}` another. */
  readonly text: string;
  readonly wanted: Wanted;
}

/** What staff type in a working week, in all five languages; worded apart from the phrase set. */
const PHRASES: readonly StaffPhrase[] = [
  { role: 'front_desk', text: 'frys {member} i två månader, bruten fot', wanted: { intent: 'freeze-subscription' } },
  { role: 'front_desk', text: 'kan du pausa {member} 3 mån resa', wanted: { intent: 'freeze-subscription' } },
  { role: 'front_desk', text: 'freeze {member} for a month, travelling', wanted: { intent: 'freeze-subscription' } },
  { role: 'front_desk', text: 'pause {other} 2 months parental leave', wanted: { intent: 'freeze-subscription' } },
  { role: 'front_desk', text: 'jäädytä {member} kuukaudeksi', wanted: { intent: 'freeze-subscription' } },
  { role: 'front_desk', text: 'frys {other} 1 måned skade', wanted: { intent: 'freeze-subscription' } },
  { role: 'front_desk', text: 'avsluta frysningen för {member}', wanted: { intent: 'end-freeze' } },
  { role: 'front_desk', text: '{member} is back, end the freeze', wanted: { intent: 'end-freeze' } },
  { role: 'front_desk', text: 'hitta {member}', wanted: { intent: 'find-member' } },
  { role: 'front_desk', text: 'where is {other}', wanted: { intent: 'find-member' } },
  { role: 'front_desk', text: 'finn {member}', wanted: { intent: 'find-member' } },
  { role: 'front_desk', text: 'etsi jäsen {other}', wanted: { intent: 'find-member' } },
  { role: 'front_desk', text: 'vilket abonnemang har {member}', wanted: { intent: 'show-subscription' } },
  { role: 'front_desk', text: 'what plan is {other} on', wanted: { intent: 'show-subscription' } },
  { role: 'front_desk', text: 'hvilket abonnement har {member}', wanted: { intent: 'show-subscription' } },
  { role: 'front_desk', text: 'ny medlem Lina Berg lina.berg@example.com', wanted: { intent: 'register-member' } },
  { role: 'front_desk', text: 'sign up Tom Reed tom.reed@example.com 0701234567', wanted: { intent: 'register-member' } },
  { role: 'front_desk', text: 'uusi jäsen Aino Laine aino@example.com', wanted: { intent: 'register-member' } },
  { role: 'front_desk', text: 'ny kunde Mette Holm mette@example.com', wanted: { intent: 'register-member' } },
  { role: 'front_desk', text: 'visa dagens pass', wanted: { view: 'classes' } },
  { role: 'front_desk', text: 'class schedule today', wanted: { view: 'classes' } },
  { role: 'front_desk', text: 'dørlogg i dag', wanted: { view: 'access' } },
  { role: 'front_desk', text: 'who came through the door this morning', wanted: { view: 'access' } },
  { role: 'front_desk', text: 'medlemslistan', wanted: { view: 'members' } },
  { role: 'front_desk', text: 'kahvikone on rikki', wanted: { nothing: true } },
  { role: 'front_desk', text: 'what is the wifi password', wanted: { nothing: true } },
  { role: 'front_desk', text: 'asdfgh', wanted: { nothing: true } },
  { role: 'owner', text: 'ändra uppsägningstiden till 60 dagar', wanted: { intent: 'change-setting' } },
  { role: 'owner', text: 'set retry attempts to 5', wanted: { intent: 'change-setting' } },
  { role: 'owner', text: 'endre karenstid til 48 timer', wanted: { intent: 'change-setting' } },
  { role: 'owner', text: 'max 4 frozen months per year', wanted: { intent: 'change-setting' } },
  { role: 'owner', text: 'visa senaste dragningen', wanted: { view: 'payment-run' } },
  { role: 'owner', text: 'open the payment runs', wanted: { view: 'payments' } },
  { role: 'owner', text: 'how did last night’s payment run go', wanted: { view: 'payment-run' } },
  { role: 'owner', text: 'vis betalingskørslerne', wanted: { view: 'payments' } },
  { role: 'owner', text: 'churn report for november', wanted: { view: 'reports' } },
  { role: 'owner', text: 'raportit', wanted: { view: 'reports' } },
  { role: 'owner', text: 'who is in dunning', wanted: { view: 'payments' } },
  { role: 'owner', text: 'settings', wanted: { view: 'settings' } },
  { role: 'owner', text: 'book a table for the staff party', wanted: { nothing: true } },
];

interface Args {
  readonly tenant: string;
  readonly times: number;
  readonly site: string;
}

function parseArgs(argv: readonly string[]): Args {
  let tenant = 'Puls Träning';
  let times = 1;
  let site = 'http://127.0.0.1:3000';
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const value = argv[i + 1] ?? '';
    if (arg === '--tenant') tenant = value;
    else if (arg === '--times') times = Number(value);
    else if (arg === '--site') site = value.replace(/\/+$/, '');
    else throw new Error(`Unknown option ${arg ?? ''}. Options: --tenant NAME, --times N, --site URL`);
    i += 1;
  }
  if (!Number.isInteger(times) || times < 1) throw new Error('--times takes a whole number, 1 or more.');
  if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(site)) throw new Error('--site must be the local site: simulated staff never ask a shared one.');
  return { tenant, times, site };
}

interface Answer {
  readonly available: boolean;
  readonly traceId?: string;
  readonly cards?: readonly { readonly intentId: string }[];
  readonly view?: { readonly viewId: string };
  readonly onTopic?: boolean;
}

/** The last answer of an ask: one JSON body, or the last of its lines. */
async function ask(site: string, userId: string, text: string): Promise<Answer | { readonly error: string }> {
  const response = await fetch(`${site}/app/intent/ask`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: `beefcake_dev_persona=${userId}` },
    body: JSON.stringify({ text }),
  });
  const body = await response.text();
  if (!response.ok) return { error: `${response.status} ${body.slice(0, 200)}` };
  const lines = body.trim().split('\n');
  return JSON.parse(lines[lines.length - 1] ?? '{}') as Answer;
}

async function usage(site: string, userId: string, event: Record<string, unknown>): Promise<void> {
  const response = await fetch(`${site}/app/intent/usage`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: `beefcake_dev_persona=${userId}` },
    body: JSON.stringify(event),
  });
  if (!response.ok) throw new Error(`usage ${String(event.event)}: ${response.status} ${await response.text()}`);
}

/** The view staff open by hand when the box did not take them there: the view itself, or the intent's own page. */
function viewWanted(wanted: Wanted): string | null {
  if ('view' in wanted) return wanted.view;
  if ('intent' in wanted) {
    const entry = INTENT_CATALOGUE.find((each) => each.id === wanted.intent);
    return entry !== undefined && 'view' in entry ? entry.view : null;
  }
  return null;
}

type Verdict =
  | 'confirmed'
  | 'reported'
  | 'dismissed'
  | 'missed'
  | 'view followed'
  | 'other view shown'
  | 'nothing, as wanted'
  | 'nothing, off topic'
  | 'unanswered';

/** The view a link can open for the wanted view: itself, or the list a view with an id sits under (`listViewOf()`). */
function linkFor(viewId: string): string {
  const view = viewById(viewId);
  return (view === undefined ? undefined : listViewOf(view))?.id ?? viewId;
}

/** What staff do with the answer, sent as the box would send it. */
async function respond(site: string, userId: string, phrase: StaffPhrase, answer: Answer, index: number): Promise<Verdict> {
  if (!answer.available || answer.traceId === undefined) return 'unanswered';
  const traceId = answer.traceId;
  const first = answer.cards?.[0]?.intentId;
  if (first !== undefined) {
    if ('intent' in phrase.wanted && first === phrase.wanted.intent) {
      // Every third one corrected a field by hand before Confirm.
      await usage(site, userId, { event: 'confirmed', intentId: first, msToConfirm: 3000 + 700 * (index % 7), pauses: index % 2, fieldsCorrected: index % 3 === 0 ? 1 : 0, traceId });
      return 'confirmed';
    }
    // A card nobody wanted: Wrong? when it was plainly wrong, closed when staff wanted only a page.
    if ('view' in phrase.wanted && index % 2 === 0) {
      await usage(site, userId, { event: 'dismissed', intentId: first, msShown: 2500, traceId });
      return 'dismissed';
    }
    await usage(site, userId, { event: 'dismissed', intentId: first, msShown: 1800, reported: true, traceId });
    return 'reported';
  }
  // The browser's own rule (`missedAsk()`): an answer with a view link, or one
  // judged off topic, is never a missed ask, whatever page staff open next.
  if (answer.view !== undefined) {
    return 'view' in phrase.wanted && answer.view.viewId === linkFor(phrase.wanted.view) ? 'view followed' : 'other view shown';
  }
  const opened = viewWanted(phrase.wanted);
  if (opened === null) return 'nothing, as wanted';
  if (answer.onTopic !== true) return 'nothing, off topic';
  await usage(site, userId, { event: 'missed', viewId: opened, traceId });
  return 'missed';
}

async function main(argv: readonly string[]): Promise<number> {
  const args = parseArgs(argv);
  const { db } = connection();
  const tenant = tenantsRepo.listTenants(adminScope({ db })).find((each) => each.name === args.tenant);
  if (tenant === undefined) throw new Error(`No tenant named "${args.tenant}". Seed first: npm run db:reset -- --scale small`);
  const scope = tenantScope(tenant.id, { db });
  const personas = new Map<StaffPhrase['role'], string>();
  for (const role of ['front_desk', 'owner'] as const) {
    const userId = usersRepo.firstStaffWithRole(scope, role);
    if (userId === null) throw new Error(`${args.tenant} has no ${role}.`);
    usersRepo.acknowledgeIntentNotice({ ...scope, actorId: userId }, new Date().toISOString());
    personas.set(role, userId);
  }
  const names = membersRepo.listMembers(scope, { status: 'active', limit: 40 }).map((each) => each.name);
  const member = (n: number): string => names[n % Math.max(1, names.length)] ?? 'Sara Lind';

  const tally = new Map<Verdict, number>();
  let index = 0;
  for (let time = 1; time <= args.times; time += 1) {
    for (const phrase of PHRASES) {
      const text = phrase.text.replace('{member}', member(index)).replace('{other}', member(index + 17));
      const userId = personas.get(phrase.role) ?? '';
      const answer = await ask(args.site, userId, text);
      const verdict: Verdict = 'error' in answer ? 'unanswered' : await respond(args.site, userId, phrase, answer, index);
      if ('error' in answer) process.stderr.write(`  ${text}: ${answer.error}\n`);
      tally.set(verdict, (tally.get(verdict) ?? 0) + 1);
      process.stdout.write(`${String(index + 1).padStart(3)} ${phrase.role.padEnd(10)} ${verdict.padEnd(18)} ${text}\n`);
      index += 1;
    }
  }
  process.stdout.write(`\n${index} asks at ${args.tenant}: ${[...tally].map(([verdict, n]) => `${n} ${verdict}`).join(', ')}.\n`);
  process.stdout.write('Traces and outcome scores reach Langfuse within a minute: Tracing, filter name = intent.ask.\n');
  const unanswered = tally.get('unanswered') ?? 0;
  if (unanswered > 0) {
    process.stderr.write(`${unanswered} of ${index} asks got no answer: is the intent box on for ${args.tenant}, and the site up?\n`);
    return 1;
  }
  return 0;
}

main(process.argv.slice(2))
  .catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  })
  .then((code) => {
    closeConnection();
    process.exitCode = code;
  });
