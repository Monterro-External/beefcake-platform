/**
 * Switching the intent box on (BCPLA-95): the owner's opt-in with its
 * acceptance event, the switch hidden for key accounts, and the first-use
 * notice that holds every ask back until the staff user has acknowledged it.
 * A seeded database and the deterministic fake engine. No network.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { askAfterNotice, switchIntentBox } from '@/app/(tenant)/app/_intent/opt-in';
import { type Connection, openDatabase } from '@/db/client';
import { runMigrations } from '@/db/migrate';
import { tenantScope } from '@/db/repositories/scope';
import * as tenantsRepo from '@/db/repositories/tenants';
import * as usersRepo from '@/db/repositories/users';
import { seedDatabase } from '@/db/seed';
import { SCALES } from '@/db/seed/blueprint';
import { PINNED_TODAY } from '@/db/seed/options';
import {
  INTENT_SUB_PROCESSORS,
  flagsInGenericList,
  offersIntentBoxSwitch,
  subProcessorNames,
  subProcessorsWithCountries,
} from '@/domain/intent-opt-in';
import { FEATURE_FLAGS } from '@/domain/tenant-settings';
import { type FakeIntentEngine, createIntegrations } from '@/integrations';
import type { Role } from '@/lib/session';

let dir: string;
let connection: Connection;
let puls: string;
let nordic: string;

const NOW = '2026-08-26T08:00:00.000Z';
const LATER = '2026-08-27T09:30:00.000Z';
const BOTH = ['TypeSafe', 'Grunden'];

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'beefcake-intent-opt-in-'));
  const path = join(dir, 'intent-opt-in.db');
  runMigrations(path);
  connection = openDatabase(path);
  seedDatabase(connection, { today: PINNED_TODAY, seed: 'intent-opt-in-test', scale: SCALES.tiny });
  puls = tenantId('Puls Träning');
  nordic = tenantId('Nordic Fitness Group');
});

afterAll(() => {
  connection.sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(() => {
  connection.sqlite.prepare("delete from tenant_settings where key = 'flag_intent_box'").run();
  connection.sqlite.prepare("delete from events where subject_id = 'intent_box'").run();
  connection.sqlite.prepare('update users set intent_notice_acknowledged_at = null').run();
});

function tenantId(name: string): string {
  return (connection.sqlite.prepare('select id from tenants where name = ?').get(name) as { id: string }).id;
}

function userOf(tenant: string, role: string): string {
  return (
    connection.sqlite.prepare('select id from users where tenant_id = ? and role = ? order by id limit 1').get(tenant, role) as {
      id: string;
    }
  ).id;
}

function scopeAs(tenant: string, role: string) {
  return tenantScope(tenant, { db: connection.db, actorId: userOf(tenant, role), actorRole: role });
}

function flagOn(tenant: string): boolean {
  return tenantsRepo.getSettings(tenantScope(tenant, { db: connection.db })).flags.intent_box;
}

function eventsAbout(tenant: string) {
  return (
    connection.sqlite
      .prepare(
        `select action, actor_id as actorId, actor_role as actorRole, payload_json as payload, at
           from events where tenant_id = ? and subject_id = 'intent_box' order by action`,
      )
      .all(tenant) as { action: string; actorId: string; actorRole: string; payload: string; at: string }[]
  ).map((row) => ({ ...row, payload: JSON.parse(row.payload) as unknown }));
}

describe('the sub-processors', () => {
  it('are TypeSafe in the United States and Grunden in Sweden', () => {
    expect(INTENT_SUB_PROCESSORS.map(({ name, country }) => [name, country])).toEqual([
      ['TypeSafe', 'United States'],
      ['Grunden', 'Sweden'],
    ]);
    expect(subProcessorNames()).toEqual(BOTH);
    expect(subProcessorsWithCountries()).toBe('TypeSafe in the United States and Grunden in Sweden');
  });
});

describe('who is offered the switch', () => {
  it('offers it to the owner of a mid or long-tail tenant', () => {
    expect(offersIntentBoxSwitch('owner', 'mid')).toBe(true);
    expect(offersIntentBoxSwitch('owner', 'long_tail')).toBe(true);
  });

  it('hides it from the owner of a key account', () => {
    expect(offersIntentBoxSwitch('owner', 'key_account')).toBe(false);
  });

  it('offers it to nobody but the owner', () => {
    for (const role of ['site_manager', 'front_desk', 'member', 'beefcake_admin']) {
      expect(offersIntentBoxSwitch(role, 'mid')).toBe(false);
    }
  });

  it('leaves the intent box out of the generic flag list, and every other flag in it', () => {
    expect(flagsInGenericList()).toEqual(FEATURE_FLAGS.filter((flag) => flag !== 'intent_box'));
  });
});

describe('the owner turns the intent box on', () => {
  it('turns the flag on and records the acceptance of both sub-processors as an event by the owner', () => {
    const result = switchIntentBox(scopeAs(puls, 'owner'), { segment: 'mid', enabled: true, accepted: BOTH, at: NOW });

    expect(result.ok).toBe(true);
    expect(flagOn(puls)).toBe(true);
    expect(eventsAbout(puls)).toEqual([
      {
        action: 'intent_box.accepted',
        actorId: userOf(puls, 'owner'),
        actorRole: 'owner',
        at: NOW,
        payload: {
          sub_processors: [
            { name: 'TypeSafe', country: 'United States' },
            { name: 'Grunden', country: 'Sweden' },
          ],
        },
      },
      {
        action: 'settings.changed',
        actorId: userOf(puls, 'owner'),
        actorRole: 'owner',
        at: NOW,
        payload: { flag: 'intent_box', enabled: true },
      },
    ]);
  });

  it('stays off and records nothing when the owner has not accepted both', () => {
    for (const accepted of [[], ['TypeSafe'], ['Grunden', 'Somebody Else']]) {
      const result = switchIntentBox(scopeAs(puls, 'owner'), { segment: 'mid', enabled: true, accepted, at: NOW });
      expect(result.ok).toBe(false);
    }
    expect(flagOn(puls)).toBe(false);
    expect(eventsAbout(puls)).toEqual([]);
  });

  it('refuses the owner of a key account, who gets it through their CSM', () => {
    const result = switchIntentBox(scopeAs(nordic, 'owner'), { segment: 'key_account', enabled: true, accepted: BOTH, at: NOW });

    expect(result.ok).toBe(false);
    expect(flagOn(nordic)).toBe(false);
    expect(eventsAbout(nordic)).toEqual([]);
  });

  it('refuses a site manager and front desk', () => {
    for (const role of ['site_manager', 'front_desk']) {
      const result = switchIntentBox(scopeAs(puls, role), { segment: 'mid', enabled: true, accepted: BOTH, at: NOW });
      expect(result.ok).toBe(false);
    }
    expect(flagOn(puls)).toBe(false);
    expect(eventsAbout(puls)).toEqual([]);
  });

  it('turns off without an acceptance, and records the change but no acceptance', () => {
    switchIntentBox(scopeAs(puls, 'owner'), { segment: 'mid', enabled: true, accepted: BOTH, at: NOW });
    const result = switchIntentBox(scopeAs(puls, 'owner'), { segment: 'mid', enabled: false, accepted: [], at: LATER });

    expect(result.ok).toBe(true);
    expect(flagOn(puls)).toBe(false);
    expect(eventsAbout(puls).map((event) => [event.action, event.at])).toEqual([
      ['intent_box.accepted', NOW],
      ['settings.changed', NOW],
      ['settings.changed', LATER],
    ]);
  });

  it("leaves another tenant's flag alone", () => {
    switchIntentBox(scopeAs(puls, 'owner'), { segment: 'mid', enabled: true, accepted: BOTH, at: NOW });
    expect(flagOn(nordic)).toBe(false);
  });
});

describe('the first-use notice', () => {
  const TEXT = 'freeze sara lind 2 months injury';

  async function ask(tenant: string, role: Role) {
    const integrations = createIntegrations({});
    const scope = scopeAs(tenant, role);
    const outcome = await askAfterNotice(scope, { text: TEXT, role, today: PINNED_TODAY }, integrations);
    return { outcome, engine: integrations.intent as FakeIntentEngine };
  }

  beforeEach(() => {
    tenantsRepo.setSetting(tenantScope(puls, { db: connection.db }), 'flag_intent_box', 'true', NOW);
  });

  it('sends nothing to the intent engine before the staff user has acknowledged the notice', async () => {
    const { outcome, engine } = await ask(puls, 'site_manager');

    expect(outcome).toEqual({ notice: 'unacknowledged' });
    expect(engine.calls).toEqual([]);
  });

  it('asks the intent engine once the staff user has acknowledged it', async () => {
    usersRepo.acknowledgeIntentNotice(scopeAs(puls, 'site_manager'), NOW);
    const { outcome, engine } = await ask(puls, 'site_manager');

    expect(outcome).toMatchObject({ available: true });
    expect(engine.calls.length).toBeGreaterThan(0);
  });

  it('is per staff user: a colleague who has not acknowledged still sends nothing', async () => {
    usersRepo.acknowledgeIntentNotice(scopeAs(puls, 'site_manager'), NOW);
    const { outcome, engine } = await ask(puls, 'front_desk');

    expect(outcome).toEqual({ notice: 'unacknowledged' });
    expect(engine.calls).toEqual([]);
  });

  it('keeps the first acknowledgement when the notice is acknowledged again', () => {
    const scope = scopeAs(puls, 'site_manager');
    usersRepo.acknowledgeIntentNotice(scope, NOW);
    usersRepo.acknowledgeIntentNotice(scope, LATER);

    expect(usersRepo.intentNoticeAcknowledgedAt(scope)).toBe(NOW);
  });

  it('sends nothing for a scope without a staff user', async () => {
    const integrations = createIntegrations({});
    const outcome = await askAfterNotice(
      tenantScope(puls, { db: connection.db }),
      { text: TEXT, role: 'front_desk', today: PINNED_TODAY },
      integrations,
    );

    expect(outcome).toEqual({ notice: 'unacknowledged' });
    expect((integrations.intent as FakeIntentEngine).calls).toEqual([]);
  });

  it("cannot acknowledge for another tenant's staff user", () => {
    const stranger = tenantScope(nordic, { db: connection.db, actorId: userOf(puls, 'site_manager'), actorRole: 'site_manager' });
    usersRepo.acknowledgeIntentNotice(stranger, NOW);

    expect(usersRepo.intentNoticeAcknowledgedAt(scopeAs(puls, 'site_manager'))).toBeNull();
  });
});

describe('a staff persona for a script', () => {
  it("is the tenant's own first user with the role, by id", () => {
    const scope = tenantScope(puls, { db: connection.db });
    expect(usersRepo.firstStaffWithRole(scope, 'front_desk')).toBe(userOf(puls, 'front_desk'));
    expect(usersRepo.firstStaffWithRole(scope, 'owner')).toBe(userOf(puls, 'owner'));
    expect(usersRepo.firstStaffWithRole(tenantScope(nordic, { db: connection.db }), 'owner')).toBe(userOf(nordic, 'owner'));
  });

  it('is null when the tenant has nobody with the role', () => {
    const scope = tenantScope(puls, { db: connection.db });
    const frontDesk = connection.sqlite.prepare("select id from users where tenant_id = ? and role = 'front_desk'").all(puls) as { id: string }[];
    connection.sqlite.prepare("update users set role = 'site_manager' where tenant_id = ? and role = 'front_desk'").run(puls);
    try {
      expect(usersRepo.firstStaffWithRole(scope, 'front_desk')).toBeNull();
    } finally {
      for (const { id } of frontDesk) connection.sqlite.prepare("update users set role = 'front_desk' where id = ?").run(id);
    }
  });
});
