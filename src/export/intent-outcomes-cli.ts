/**
 * Print the intent box's daily outcome report (BCPLA-105).
 *
 *   npm run report:intent-outcomes -- --since 2026-11-01 --tenant ten_000000b
 *
 * Confirmed, corrected and dismissed intent cards per tenant, intent and
 * site-local day, read from `events`. Every tenant without `--tenant`. No job
 * and no page: product staff run it the day after.
 */

import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { closeConnection, connection } from '@/db/client';
import { adminScope, tenantScope } from '@/db/repositories/scope';
import * as tenantsRepo from '@/db/repositories/tenants';
import { type PlainDate, addDays, assertPlainDate } from '@/domain/dates';
import { type IntentOutcomeRow, allIntentOutcomesByDay, intentOutcomesByDay } from './reports';
import { seededToday } from './signals';

const HELP = `
Print confirmed, corrected and dismissed intent cards per tenant, intent and
site-local day, from the intent box's usage events.

  npm run report:intent-outcomes [-- options]

  --since YYYY-MM-DD   First site-local day to include. Default: 7 days before
                       the date the local database was seeded for.
  --tenant ID|NAME     One tenant, by id or name. Default: every tenant.
`;

export interface OutcomeCliArgs {
  since?: PlainDate;
  tenant?: string;
}

export function parseArgs(argv: readonly string[]): OutcomeCliArgs {
  const args: OutcomeCliArgs = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] as string;
    const [flag, inline] = arg.includes('=') ? arg.split('=', 2) : [arg, undefined];
    const take = (): string => {
      const value = inline ?? argv[i + 1];
      if (value === undefined) throw new Error(`${flag} needs a value`);
      if (inline === undefined) i += 1;
      return value;
    };
    switch (flag) {
      case '--since':
        args.since = assertPlainDate(take());
        break;
      case '--tenant':
        args.tenant = take();
        break;
      case '--help':
        process.stdout.write(HELP);
        process.exit(0);
        break;
      default:
        throw new Error(`Unknown flag ${flag}`);
    }
  }
  return args;
}

function percent(share: number): string {
  return `${(share * 100).toFixed(1)}%`;
}

/** The report as a fixed-width table, one line per tenant, day and intent. */
export function formatOutcomeTable(rows: readonly IntentOutcomeRow[], tenantNames: ReadonlyMap<string, string>): string {
  const header = ['tenant', 'day', 'intent', 'cards', 'confirmed', '%', 'corrected', '%', 'dismissed', '%', 'fields corrected'];
  const body = rows.map((row) => [
    tenantNames.get(row.tenantId) ?? row.tenantId,
    row.day,
    row.intentId,
    String(row.cards),
    String(row.confirmed),
    percent(row.confirmedShare),
    String(row.corrected),
    percent(row.correctedShare),
    String(row.dismissed),
    percent(row.dismissedShare),
    String(row.fieldsCorrected),
  ]);
  // A loop, not Math.max(...rows): a fleet-wide report can have more rows than a call takes arguments.
  const widths = header.map((cell) => cell.length);
  for (const cells of body) {
    cells.forEach((cell, column) => (widths[column] = Math.max(widths[column] ?? 0, cell.length)));
  }
  // Text columns (tenant, day, intent) to the left, numbers to the right.
  const line = (cells: readonly string[]): string =>
    cells
      .map((cell, column) => (column < 3 ? cell.padEnd(widths[column] ?? 0) : cell.padStart(widths[column] ?? 0)))
      .join('  ')
      .trimEnd();
  return [line(header), ...body.map(line)].join('\n');
}

/** What the report prints: a heading line, then the table or a line saying there were no intent cards. */
export function outcomeReport(report: {
  readonly who: string;
  readonly since: PlainDate;
  readonly rows: readonly IntentOutcomeRow[];
  readonly seconds: string;
  readonly tenantNames: ReadonlyMap<string, string>;
}): string {
  const { who, since, rows, seconds, tenantNames } = report;
  const heading = `Intent outcomes for ${who}, from ${since} (${rows.length} rows, ${seconds}s)\n`;
  return rows.length === 0
    ? `${heading}No intent cards in this period.\n`
    : `${heading}${formatOutcomeTable(rows, tenantNames)}\n`;
}

export function main(argv: readonly string[]): number {
  const args = parseArgs(argv);
  const { db } = connection();
  const admin = adminScope({ db });
  const since = args.since ?? addDays(seededToday(db), -7);
  const all = tenantsRepo.listTenants(admin);
  const tenantNames = new Map(all.map((tenant) => [tenant.id, tenant.name]));

  const startedAt = Date.now();
  let rows: IntentOutcomeRow[];
  let who = 'every tenant';
  if (args.tenant === undefined) {
    rows = allIntentOutcomesByDay(admin, since);
  } else {
    const tenant = all.find((candidate) => candidate.id === args.tenant || candidate.name === args.tenant);
    if (tenant === undefined) throw new Error(`No tenant ${args.tenant}`);
    who = tenant.name;
    rows = intentOutcomesByDay(tenantScope(tenant.id, { db, actorRole: 'system' }), since);
  }
  const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);

  process.stdout.write(outcomeReport({ who, since, rows, seconds, tenantNames }));
  return 0;
}

const invokedDirectly =
  process.argv[1] !== undefined && fileURLToPath(import.meta.url) === resolve(process.argv[1]);

if (invokedDirectly) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`\nReport failed: ${(error as Error).message}\n`);
    process.exitCode = 1;
  } finally {
    closeConnection();
  }
}
