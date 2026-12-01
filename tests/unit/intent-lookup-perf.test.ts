/**
 * The intent box's member lookup answers within 50 ms at key-account scale
 * (Spec BCPLA-85, BCPLA-88): it runs on every pause in typing, before the
 * decision model is asked, at Nordic Fitness Group full scale (~22,000 members).
 *
 * Skipped unless BEEFCAKE_PERF_DB points to a full-scale database, because the
 * CI unit job has no seeded database. The database is opened read-only.
 *
 * How to run:
 *
 *   BEEFCAKE_DB=/tmp/perf/beefcake.db npm run db:reset          # full scale, ~15 s
 *   BEEFCAKE_PERF_DB=/tmp/perf/beefcake.db TZ=UTC npx vitest run tests/unit/intent-lookup-perf.test.ts
 *
 * Each case makes one warm-up call, then takes the median of five timed calls
 * and logs it.
 */

import { existsSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Connection, openDatabase } from '@/db/client';
import { lookUpMembers } from '@/db/repositories/members';
import { tenantScope } from '@/db/repositories/scope';

const PERF_DB = process.env.BEEFCAKE_PERF_DB;
const LIMIT_MS = 50;
const RUNS = 5;

describe.skipIf(PERF_DB === undefined || PERF_DB === '')(
  'the intent box member lookup at Nordic Fitness Group full scale',
  () => {
    let connection: Connection;
    let tenantId: string;

    beforeAll(() => {
      if (!existsSync(PERF_DB as string)) throw new Error(`BEEFCAKE_PERF_DB not found: ${PERF_DB}`);
      connection = openDatabase(PERF_DB as string, { readonly: true });
      const tenant = connection.sqlite
        .prepare("select id from tenants where name = 'Nordic Fitness Group'")
        .get() as { id: string } | undefined;
      if (tenant === undefined) throw new Error('Nordic Fitness Group is not in the database');
      tenantId = tenant.id;
      const members = (
        connection.sqlite.prepare('select count(*) as n from members where tenant_id = ?').get(tenantId) as {
          n: number;
        }
      ).n;
      if (members < 15_000) throw new Error(`not a full-scale database: ${members} members`);
    });

    afterAll(() => {
      connection?.sqlite.close();
    });

    const texts = [
      'freeze anna',
      'freeze sara lind 2 months injury',
      'register new member erik holm solna alla gym',
      'an',
      'show annas subscription and end the freeze for johan berg in solna today please',
      // An email, a phone number and a card id are each matched exactly, on their own columns.
      'find anna.berg@example.se +46701234567 card_0000abc',
    ];

    it.each(texts)('answers "%s" within 50 ms', (text) => {
      const scope = tenantScope(tenantId, { db: connection.db });
      const warm = lookUpMembers(scope, text);
      const times: number[] = [];
      for (let i = 0; i < RUNS; i++) {
        const start = performance.now();
        lookUpMembers(scope, text);
        times.push(performance.now() - start);
      }
      times.sort((a, b) => a - b);
      const ms = times[Math.floor(RUNS / 2)] as number;
      console.log(`intent lookup perf: "${text}": ${ms.toFixed(1)} ms (${warm.total} members match)`);
      expect(ms).toBeLessThan(LIMIT_MS);
    });
  },
);
