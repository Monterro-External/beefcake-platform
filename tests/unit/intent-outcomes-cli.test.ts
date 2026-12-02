/**
 * The daily outcome report's command line (BCPLA-105): its flags, the table it
 * prints, the line it prints for a period with no intent cards, and a
 * fleet-wide report of more rows than a function call takes arguments.
 */

import { describe, expect, it } from 'vitest';
import type { PlainDate } from '@/domain/dates';
import type { IntentOutcomeRow } from '@/domain/intent-outcomes';
import { formatOutcomeTable, outcomeReport, parseArgs } from '@/export/intent-outcomes-cli';

function row(over: Partial<IntentOutcomeRow> = {}): IntentOutcomeRow {
  return {
    tenantId: 'ten_puls',
    day: '2026-11-30' as PlainDate,
    intentId: 'freeze-subscription',
    cards: 8,
    confirmed: 5,
    corrected: 2,
    dismissed: 1,
    confirmedShare: 5 / 8,
    correctedShare: 2 / 8,
    dismissedShare: 1 / 8,
    fieldsCorrected: 3,
    ...over,
  };
}

const NAMES = new Map([['ten_puls', 'Puls Träning']]);

describe('the outcome report’s flags', () => {
  it('takes --since and --tenant, each with its value after it', () => {
    expect(parseArgs(['--since', '2026-11-01', '--tenant', 'ten_x'])).toEqual({ since: '2026-11-01', tenant: 'ten_x' });
  });

  it('takes a value written into the flag with an equals sign, and a tenant by name', () => {
    expect(parseArgs(['--since=2026-11-01', '--tenant=Puls Träning'])).toEqual({ since: '2026-11-01', tenant: 'Puls Träning' });
  });

  it('takes nothing as every tenant from the default day', () => {
    expect(parseArgs([])).toEqual({});
  });

  it('refuses a flag with no value, an unknown flag and a day that is not one', () => {
    expect(() => parseArgs(['--since'])).toThrow('--since needs a value');
    expect(() => parseArgs(['--tenant'])).toThrow('--tenant needs a value');
    expect(() => parseArgs(['--days', '3'])).toThrow('Unknown flag --days');
    expect(() => parseArgs(['--since', '2026-13-01'])).toThrow();
  });
});

describe('the outcome table', () => {
  it('names the tenant, puts text to the left and numbers and shares to the right', () => {
    const table = formatOutcomeTable([row(), row({ intentId: 'find-member', cards: 12, confirmed: 12, corrected: 0, dismissed: 0, confirmedShare: 1, correctedShare: 0, dismissedShare: 0, fieldsCorrected: 0 })], NAMES);
    const lines = table.split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatch(/^tenant\s+day\s+intent\s+cards\s+confirmed\s+%\s+corrected\s+%\s+dismissed\s+%\s+fields corrected$/);
    expect(lines[1]).toMatch(/^Puls Träning  2026-11-30  freeze-subscription\s+8\s+5\s+62\.5%\s+2\s+25\.0%\s+1\s+12\.5%\s+3$/);
    expect(lines[2]).toMatch(/^Puls Träning  2026-11-30  find-member\s+12\s+12\s+100\.0%\s+0\s+0\.0%\s+0\s+0\.0%\s+0$/);
    // Right-aligned: the cards column ends in the same place on every line.
    const end = (line: string | undefined, cell: string) => (line ?? '').indexOf(cell, 40) + cell.length;
    expect(end(lines[1], ' 8 ')).toBe(end(lines[2], '12 '));
  });

  it('names a tenant it has no name for by its id', () => {
    expect(formatOutcomeTable([row({ tenantId: 'ten_gone' })], NAMES)).toContain('ten_gone');
  });

  it('prints a fleet-wide report of more rows than a function call takes arguments', () => {
    // 340 tenants, six intents, 100 days: 204,000 rows.
    const rows = Array.from({ length: 210_000 }, (_, index) => row({ tenantId: `ten_${index}` }));
    const table = formatOutcomeTable(rows, NAMES);
    expect(table.split('\n')).toHaveLength(210_001);
  });
});

describe('the outcome report as printed', () => {
  it('says so when the period had no intent cards', () => {
    expect(outcomeReport({ who: 'Puls Träning', since: '2026-11-01' as PlainDate, rows: [], seconds: '0.1', tenantNames: NAMES })).toBe(
      'Intent outcomes for Puls Träning, from 2026-11-01 (0 rows, 0.1s)\nNo intent cards in this period.\n',
    );
  });

  it('prints the table under the heading otherwise', () => {
    const printed = outcomeReport({ who: 'every tenant', since: '2026-11-01' as PlainDate, rows: [row()], seconds: '0.2', tenantNames: NAMES });
    expect(printed).toBe(`Intent outcomes for every tenant, from 2026-11-01 (1 rows, 0.2s)\n${formatOutcomeTable([row()], NAMES)}\n`);
  });
});
