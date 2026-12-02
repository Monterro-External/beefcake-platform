/**
 * One rule for which views a role may open (BCPLA-112, BCPLA-117, PR #53
 * review): the view link the box offers is gated by `mayOpenAs()`, and the
 * view a Wrong? or a missed ask reports back is accepted by the same rule.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mayOpenAs } from '@/app/(tenant)/app/_intent/ask';
import { recordUsage } from '@/app/(tenant)/app/_intent/usage';
import { type Connection, openDatabase } from '@/db/client';
import { runMigrations } from '@/db/migrate';
import { type TenantScope, tenantScope } from '@/db/repositories/scope';
import * as tenantsRepo from '@/db/repositories/tenants';
import { seedDatabase } from '@/db/seed';
import { SCALES } from '@/db/seed/blueprint';
import { PINNED_TODAY } from '@/db/seed/options';
import { VIEW_MAP } from '@/domain/intent-catalogue';
import { TENANT_ROLES } from '@/lib/session';

const TRACE = '0b5c8f9e-3a1d-4c2b-9e7f-6d5a4b3c2d1e';
const AT = '2026-08-26T08:00:00.000Z';

let dir: string;
let connection: Connection;
let scope: TenantScope;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'beefcake-intent-view-gate-'));
  const path = join(dir, 'intent-view-gate.db');
  runMigrations(path);
  connection = openDatabase(path);
  seedDatabase(connection, { today: PINNED_TODAY, seed: 'intent-view-gate-test', scale: SCALES.tiny });
  const puls = (connection.sqlite.prepare('select id from tenants where name = ?').get('Puls Träning') as { id: string }).id;
  scope = tenantScope(puls, { db: connection.db });
  tenantsRepo.setSetting(scope, 'flag_intent_box', 'true', AT);
});

afterAll(() => {
  connection.sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('the views a role may report on', () => {
  it('are exactly the views the box may offer that role a link to', () => {
    for (const role of TENANT_ROLES) {
      for (const view of VIEW_MAP) {
        const offered = view.permission === null || mayOpenAs(role)(view.permission);
        for (const event of ['view-reported', 'missed'] as const) {
          const outcome = recordUsage(scope, { role, body: { event, viewId: view.id, traceId: TRACE }, at: AT });
          expect({ role, view: view.id, event, accepted: outcome.ok }).toEqual({ role, view: view.id, event, accepted: offered });
        }
      }
    }
  });

  it('include some a front desk may not open, so the rule is tried both ways', () => {
    const closed = VIEW_MAP.filter((view) => view.permission !== null && !mayOpenAs('front_desk')(view.permission));
    expect(closed.length).toBeGreaterThan(0);
  });
});
