/**
 * Drizzle applies a journal entry only when its `when` is later than the last
 * applied migration's. An entry stamped earlier is skipped without an error on
 * every database that already ran the previous one, so a fresh CI database has
 * the column and a developer's database does not. 0001 is stamped in 2027, so a
 * migration generated today would be skipped (found in BCPLA-85).
 */

import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

interface JournalEntry {
  readonly idx: number;
  readonly when: number;
  readonly tag: string;
}

const migrations = new URL('../../src/db/migrations/', import.meta.url);
const journal = JSON.parse(readFileSync(new URL('meta/_journal.json', migrations), 'utf8')) as {
  readonly entries: readonly JournalEntry[];
};

describe('the migration journal', () => {
  it('stamps every entry later than the one before it, so none is skipped', () => {
    const late = journal.entries.filter(
      (entry, i) => i > 0 && entry.when <= (journal.entries[i - 1]?.when ?? 0),
    );
    expect(
      late.map((e) => e.tag),
      'raise `when` above the previous entry',
    ).toEqual([]);
  });

  it('numbers its entries in order from zero', () => {
    expect(journal.entries.map((e) => e.idx)).toEqual(journal.entries.map((_, i) => i));
  });

  it('has exactly one entry for each SQL file', () => {
    const files = readdirSync(migrations)
      .filter((f) => f.endsWith('.sql'))
      .map((f) => f.replace(/\.sql$/, ''))
      .sort();
    expect(journal.entries.map((e) => e.tag).sort()).toEqual(files);
  });
});
