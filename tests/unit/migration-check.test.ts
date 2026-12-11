/**
 * CI rejects edits to a migration that already exists on the pull request's
 * base (BCPLA-134): modifying, deleting or renaming a migration SQL file or
 * snapshot, or rewriting the journal instead of appending to it.
 * `docs/agents/rules.md`: "never edited after it has run anywhere. Add a new one."
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { findMigrationViolations, isMigrationFile, formatViolations, gitChanges, readJournalAt, FIX } = require('../../.github/scripts/migration-check.cjs');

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

  it('treats a migration added by the pull request then edited later in the same pull request as added, not modified, against a real git history', () => {
    // findMigrationViolations trusts gitChanges' status. The case this guards
    // is gitChanges itself, not the pure function: a file added in one commit
    // and edited again in a later commit of the same PR must still show up
    // as "added" when diffed merge-base...head, because `git diff -M <merge-base>
    // <head>` compares trees, not commit-by-commit. A real git repo is the
    // only thing that can prove that, so this drives gitChanges with real git
    // instead of a fake exec.
    const dir = mkdtempSync(join(tmpdir(), 'beefcake-migration-check-'));
    try {
      const exec = (args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
      exec(['init', '-q', '-b', 'main']);
      exec(['config', 'user.email', 'test@example.com']);
      exec(['config', 'user.name', 'Test']);

      writeFileSync(join(dir, 'README.md'), 'base\n');
      exec(['add', '.']);
      exec(['commit', '-q', '-m', 'base']);
      const mergeBase = exec(['rev-parse', 'HEAD']).trim();

      mkdirSync(join(dir, 'src/db/migrations'), { recursive: true });
      writeFileSync(join(dir, 'src/db/migrations/0003_new.sql'), 'select 1;\n');
      exec(['add', '.']);
      exec(['commit', '-q', '-m', 'add migration (PR commit 1)']);

      writeFileSync(join(dir, 'src/db/migrations/0003_new.sql'), 'select 1; -- tweak\n');
      exec(['add', '.']);
      exec(['commit', '-q', '-m', 'tweak the same migration (PR commit 2)']);
      const head = exec(['rev-parse', 'HEAD']).trim();

      const changes = gitChanges(mergeBase, head, exec);
      expect(changes).toEqual([{ status: 'added', path: 'src/db/migrations/0003_new.sql' }]);

      const violations = findMigrationViolations(input({ changes }));
      expect(violations).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('reports a rename through gitChanges against a real git history', () => {
    const dir = mkdtempSync(join(tmpdir(), 'beefcake-migration-check-'));
    try {
      const exec = (args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
      exec(['init', '-q', '-b', 'main']);
      exec(['config', 'user.email', 'test@example.com']);
      exec(['config', 'user.name', 'Test']);

      writeFileSync(join(dir, 'README.md'), 'base\n');
      mkdirSync(join(dir, 'src/db/migrations'), { recursive: true });
      writeFileSync(join(dir, 'src/db/migrations/0000_initial_schema.sql'), 'select 1;\n');
      exec(['add', '.']);
      exec(['commit', '-q', '-m', 'base, with the migration already merged']);
      const mergeBase = exec(['rev-parse', 'HEAD']).trim();

      exec(['mv', 'src/db/migrations/0000_initial_schema.sql', 'src/db/migrations/0000_renamed.sql']);
      exec(['commit', '-q', '-m', 'rename migration (PR commit)']);
      const head = exec(['rev-parse', 'HEAD']).trim();

      const changes = gitChanges(mergeBase, head, exec);
      expect(changes).toEqual([{
        status: 'renamed',
        previousPath: 'src/db/migrations/0000_initial_schema.sql',
        path: 'src/db/migrations/0000_renamed.sql',
      }]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('reports a delete through gitChanges against a real git history', () => {
    const dir = mkdtempSync(join(tmpdir(), 'beefcake-migration-check-'));
    try {
      const exec = (args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
      exec(['init', '-q', '-b', 'main']);
      exec(['config', 'user.email', 'test@example.com']);
      exec(['config', 'user.name', 'Test']);

      writeFileSync(join(dir, 'README.md'), 'base\n');
      mkdirSync(join(dir, 'src/db/migrations'), { recursive: true });
      writeFileSync(join(dir, 'src/db/migrations/0000_initial_schema.sql'), 'select 1;\n');
      exec(['add', '.']);
      exec(['commit', '-q', '-m', 'base, with the migration already merged']);
      const mergeBase = exec(['rev-parse', 'HEAD']).trim();

      exec(['rm', '-q', 'src/db/migrations/0000_initial_schema.sql']);
      exec(['commit', '-q', '-m', 'delete migration (PR commit)']);
      const head = exec(['rev-parse', 'HEAD']).trim();

      const changes = gitChanges(mergeBase, head, exec);
      expect(changes).toEqual([{ status: 'deleted', path: 'src/db/migrations/0000_initial_schema.sql' }]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('reports a modify through gitChanges against a real git history', () => {
    const dir = mkdtempSync(join(tmpdir(), 'beefcake-migration-check-'));
    try {
      const exec = (args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
      exec(['init', '-q', '-b', 'main']);
      exec(['config', 'user.email', 'test@example.com']);
      exec(['config', 'user.name', 'Test']);

      writeFileSync(join(dir, 'README.md'), 'base\n');
      mkdirSync(join(dir, 'src/db/migrations'), { recursive: true });
      writeFileSync(join(dir, 'src/db/migrations/0000_initial_schema.sql'), 'select 1;\n');
      exec(['add', '.']);
      exec(['commit', '-q', '-m', 'base, with the migration already merged']);
      const mergeBase = exec(['rev-parse', 'HEAD']).trim();

      writeFileSync(join(dir, 'src/db/migrations/0000_initial_schema.sql'), 'select 2; -- edited\n');
      exec(['add', '.']);
      exec(['commit', '-q', '-m', 'edit migration (PR commit)']);
      const head = exec(['rev-parse', 'HEAD']).trim();

      const changes = gitChanges(mergeBase, head, exec);
      expect(changes).toEqual([{ status: 'modified', path: 'src/db/migrations/0000_initial_schema.sql' }]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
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

  it('reads the journal at a ref that has one, against a real git history', () => {
    const dir = mkdtempSync(join(tmpdir(), 'beefcake-migration-check-'));
    try {
      const exec = (args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
      exec(['init', '-q', '-b', 'main']);
      exec(['config', 'user.email', 'test@example.com']);
      exec(['config', 'user.name', 'Test']);

      mkdirSync(join(dir, 'src/db/migrations/meta'), { recursive: true });
      const withJournal = journal('0000_initial_schema');
      writeFileSync(join(dir, JOURNAL_PATH), JSON.stringify(withJournal));
      exec(['add', '.']);
      exec(['commit', '-q', '-m', 'add journal']);
      const ref = exec(['rev-parse', 'HEAD']).trim();

      expect(readJournalAt(ref, exec)).toEqual(withJournal);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('falls back to an empty journal at a ref that has none, against a real git history', () => {
    const dir = mkdtempSync(join(tmpdir(), 'beefcake-migration-check-'));
    try {
      const exec = (args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
      exec(['init', '-q', '-b', 'main']);
      exec(['config', 'user.email', 'test@example.com']);
      exec(['config', 'user.name', 'Test']);

      writeFileSync(join(dir, 'README.md'), 'no journal here\n');
      exec(['add', '.']);
      exec(['commit', '-q', '-m', 'base, before the journal existed']);
      const ref = exec(['rev-parse', 'HEAD']).trim();

      expect(readJournalAt(ref, exec)).toEqual({ entries: [] });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('lists every offending file and names the fix', () => {
    const message = formatViolations(['src/db/migrations/0000_initial_schema.sql', JOURNAL_PATH]);
    expect(message).toBe(
      `src/db/migrations/0000_initial_schema.sql: ${FIX}\n${JOURNAL_PATH}: ${FIX}`,
    );
  });
});
