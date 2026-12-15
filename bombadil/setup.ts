/**
 * Prepares the database the site runs on (data/beefcake.db, or $BEEFCAKE_DB)
 * for a Bombadil run against the intent box (BCPLA-85), and writes what the
 * specification needs to know into bombadil/.generated/fixture.json.
 *
 *   npm run db:reset -- --scale small
 *   npx tsx bombadil/setup.ts [--tenant 'Puls Träning'] [--role front_desk]
 *
 * It turns the tenant's intent_box flag on and acknowledges the first-use
 * notice for every staff user of the tenant, so the box asks at once. Black box
 * like the e2e helpers: SQL only, nothing from src.
 */

import Database from 'better-sqlite3';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const args = process.argv.slice(2);
const option = (name: string, fallback: string): string => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 && args[at + 1] !== undefined ? args[at + 1]! : fallback;
};
const tenantName = option('tenant', 'Puls Träning');
const role = option('role', 'front_desk');

const db = new Database(resolve(process.env.BEEFCAKE_DB ?? 'data/beefcake.db'));
db.pragma('busy_timeout = 5000');

const tenant = db.prepare('select id from tenants where name = ?').get(tenantName) as { id: string } | undefined;
if (tenant === undefined) throw new Error(`No tenant ${tenantName}; run npm run db:reset -- --scale small`);

const user = db
  .prepare('select id from users where tenant_id = ? and role = ? order by id limit 1')
  .get(tenant.id, role) as { id: string } | undefined;
if (user === undefined) throw new Error(`No ${role} at ${tenantName}`);

const now = new Date().toISOString();
db.transaction(() => {
  db.prepare(
    `insert into tenant_settings (tenant_id, key, value, updated_at) values (?, 'flag_intent_box', 'true', ?)
     on conflict (tenant_id, key) do update set value = excluded.value, updated_at = excluded.updated_at`,
  ).run(tenant.id, now);
  db.prepare(
    `update users set intent_notice_acknowledged_at = ?
      where tenant_id = ? and role in ('owner', 'site_manager', 'front_desk') and intent_notice_acknowledged_at is null`,
  ).run(now, tenant.id);
})();

const members = db
  .prepare('select id, name, email from members where tenant_id = ? order by id')
  .all(tenant.id) as { id: string; name: string; email: string }[];
const ownNames = new Set(members.map((member) => member.name.toLowerCase()));
// Names that exist only at other tenants: an intent card that shows one of them is a leak.
const foreignNames = (
  db.prepare('select distinct name from members where tenant_id != ? order by id limit 400').all(tenant.id) as { name: string }[]
)
  .map((row) => row.name)
  .filter((name) => !ownNames.has(name.toLowerCase()))
  .slice(0, 12);
const sites = (db.prepare('select name from sites where tenant_id = ? order by id').all(tenant.id) as { name: string }[]).map(
  (row) => row.name,
);
const plans = (
  db.prepare('select name from plans where tenant_id = ? and active = 1 order by id').all(tenant.id) as { name: string }[]
).map((row) => row.name);

// What staff might type: the phrase set as it is, and the same tasks with the tenant's real members.
type Phrase = { text: string; kind: string; role?: string };
const phraseSet = (JSON.parse(readFileSync('tests/intent-phrases/phrases.json', 'utf8')) as { phrases: Phrase[] }).phrases;
const fromSet = phraseSet
  .filter((phrase) => phrase.kind !== 'not-allowed' || phrase.role === role)
  .map((phrase) => phrase.text);

const some = members.filter((_, index) => index % Math.max(1, Math.floor(members.length / 15)) === 0).slice(0, 15);
const site = sites[0] ?? 'Solna';
const plan = plans[0] ?? 'Alla Gym';
const fromSeed = some.flatMap((member, index) => {
  const name = member.name.toLowerCase();
  const first = name.split(' ')[0] ?? name;
  return [
    `freeze ${name} 2 months injury`,
    `frys ${name} 1 månad sjukdom`,
    `end ${name}'s freeze`,
    `find ${name}`,
    `find ${first}`,
    `show ${name}'s subscription`,
    `register new member Test Person${index} bombadil${index}@example.se ${site} ${plan}`,
    `register new member Sara Berg ${member.email} ${site} ${plan}`,
  ];
});
const settings = ['notice period 60 days', 'notice period 400 days', 'notice period 0 days', 'freeze a sub'];
const leaks = foreignNames.flatMap((name) => [`find ${name.toLowerCase()}`, `show ${name.toLowerCase()}'s subscription`]);

// Every member of every other tenant: one of these on the tenant's pages is a leak (AC16, ADR-0001).
const foreignMemberIds = (
  db.prepare('select id from members where tenant_id != ? order by id').all(tenant.id) as { id: string }[]
).map((row) => row.id);

// Names that exist only at other tenants, all of them: one in a card's member field is a leak.
const foreignOnlyNames = [
  ...new Set(
    (db.prepare('select name from members where tenant_id != ?').all(tenant.id) as { name: string }[])
      .map((row) => row.name)
      .filter((name) => !ownNames.has(name.toLowerCase())),
  ),
];

const fixture = {
  tenantName,
  tenantId: tenant.id,
  role,
  userId: user.id,
  memberIds: members.map((member) => member.id),
  memberNames: members.map((member) => member.name),
  foreignNames,
  foreignMemberIds,
  foreignOnlyNames,
  phrases: [...fromSeed, ...settings, ...leaks, ...fromSet],
};

mkdirSync('bombadil/.generated', { recursive: true });
writeFileSync('bombadil/.generated/fixture.json', `${JSON.stringify(fixture, null, 2)}\n`);
console.log(
  `${tenantName}: intent box on, notice acknowledged; ${role} ${user.id}; ${members.length} members, ` +
    `${fixture.phrases.length} phrases, ${foreignNames.length} foreign names`,
);
console.log(`Cookie: --cookie 'beefcake_dev_persona=${user.id}; Path=/'`);
