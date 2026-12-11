/**
 * CI rejects edits to a migration that already exists on the pull request's
 * base (BCPLA-134): modifying, deleting or renaming a migration SQL file or
 * snapshot, or rewriting the journal instead of appending to it.
 * `docs/agents/rules.md`: "never edited after it has run anywhere. Add a new one."
 */

import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { findMigrationViolations, isMigrationFile, formatViolations, FIX } = require('../../.github/scripts/migration-check.cjs');

const JOURNAL_PATH = 'src/db/migrations/meta/_journal.json';

const entry = (idx: number, tag: string) => ({ idx, version: '6', when: 1700000000000 + idx, tag, breakpoints: true });

function journal(...tags: string[]) {
  return { entries: tags.map((tag, idx) => entry(idx, tag)) };
}

function input(overrides: Partial<Parameters<typeof findMigrationViolations>[0]> = {}) {
  return {
    changes: [],
    baseJournal: journal('0000_initial_schema'),
    headJournal: journal('0000_initial_schema'),
    ...overrides,
  };
}

describe('recognising a migration file', () => {
  it('is a SQL file or a snapshot under the migrations directory', () => {
    expect(isMigrationFile('src/db/migrations/0003_new.sql')).toBe(true);
    expect(isMigrationFile('src/db/migrations/meta/0003_snapshot.json')).toBe(true);
  });

  it('is not the journal, and not a file outside the migrations directory', () => {
    expect(isMigrationFile(JOURNAL_PATH)).toBe(false);
    expect(isMigrationFile('src/db/schema.ts')).toBe(false);
  });
});

describe('the migration check', () => {
  it('passes a new migration added by the pull request', () => {
    const violations = findMigrationViolations(input({
      changes: [{ status: 'added', path: 'src/db/migrations/0003_new.sql' }],
    }));
    expect(violations).toEqual([]);
  });

  it('passes editing a migration that was added in the same pull request', () => {
    // Against the merge base this file never existed, so the diff still says "added".
    const violations = findMigrationViolations(input({
      changes: [{ status: 'added', path: 'src/db/migrations/0003_new.sql' }],
    }));
    expect(violations).toEqual([]);
  });

  it('passes appending a new entry to the journal', () => {
    const violations = findMigrationViolations(input({
      changes: [{ status: 'modified', path: JOURNAL_PATH }],
      baseJournal: journal('0000_initial_schema'),
      headJournal: journal('0000_initial_schema', '0001_added'),
    }));
    expect(violations).toEqual([]);
  });

  it('fails modifying a migration SQL file that exists at the merge base', () => {
    const violations = findMigrationViolations(input({
      changes: [{ status: 'modified', path: 'src/db/migrations/0000_initial_schema.sql' }],
    }));
    expect(violations).toEqual(['src/db/migrations/0000_initial_schema.sql']);
  });

  it('fails deleting a migration SQL file that exists at the merge base', () => {
    const violations = findMigrationViolations(input({
      changes: [{ status: 'deleted', path: 'src/db/migrations/0000_initial_schema.sql' }],
    }));
    expect(violations).toEqual(['src/db/migrations/0000_initial_schema.sql']);
  });

  it('fails renaming a migration SQL file that exists at the merge base', () => {
    const violations = findMigrationViolations(input({
      changes: [{ status: 'renamed', previousPath: 'src/db/migrations/0000_initial_schema.sql', path: 'src/db/migrations/0000_renamed.sql' }],
    }));
    expect(violations).toEqual(['src/db/migrations/0000_initial_schema.sql']);
  });

  it('fails changing an existing snapshot', () => {
    const violations = findMigrationViolations(input({
      changes: [{ status: 'modified', path: 'src/db/migrations/meta/0000_snapshot.json' }],
    }));
    expect(violations).toEqual(['src/db/migrations/meta/0000_snapshot.json']);
  });

  it('fails rewriting an existing journal entry', () => {
    const violations = findMigrationViolations(input({
      changes: [{ status: 'modified', path: JOURNAL_PATH }],
      baseJournal: journal('0000_initial_schema'),
      headJournal: { entries: [{ ...entry(0, '0000_initial_schema'), when: 999 }] },
    }));
    expect(violations).toEqual([JOURNAL_PATH]);
  });

  it('fails removing an existing journal entry', () => {
    const violations = findMigrationViolations(input({
      changes: [{ status: 'modified', path: JOURNAL_PATH }],
      baseJournal: journal('0000_initial_schema', '0001_added'),
      headJournal: journal('0000_initial_schema'),
    }));
    expect(violations).toEqual([JOURNAL_PATH]);
  });

  it('fails reordering existing journal entries', () => {
    const violations = findMigrationViolations(input({
      changes: [{ status: 'modified', path: JOURNAL_PATH }],
      baseJournal: journal('0000_initial_schema', '0001_added'),
      headJournal: { entries: [entry(0, '0001_added'), entry(1, '0000_initial_schema')] },
    }));
    expect(violations).toEqual([JOURNAL_PATH]);
  });

  it('lists every offending file and names the fix', () => {
    const message = formatViolations(['src/db/migrations/0000_initial_schema.sql', JOURNAL_PATH]);
    expect(message).toBe(
      `src/db/migrations/0000_initial_schema.sql: ${FIX}\n${JOURNAL_PATH}: ${FIX}`,
    );
  });
});
