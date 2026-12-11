// CI rejects a pull request that edits a migration that already ran (BCPLA-134,
// docs/agents/rules.md: "src/db/migrations/ ... never edited after it has run
// anywhere. Add a new one."). Modifying, deleting or renaming a migration SQL
// file or snapshot that exists at the merge base is a violation. So is rewriting
// the journal instead of appending to it. A file added in the pull request is
// never a violation, even if it is edited again later in the same PR: against
// the merge base it is still "added".
//
//   npm run migration:check                          this branch vs origin/develop
//   node .github/scripts/migration-check.cjs <base> <head>
const { execFileSync } = require('node:child_process');

const MIGRATIONS_DIR = 'src/db/migrations';
const JOURNAL_PATH = `${MIGRATIONS_DIR}/meta/_journal.json`;
const FIX = 'add a new migration instead';

function isMigrationFile(filePath) {
  if (typeof filePath !== 'string') return false;
  if (filePath === JOURNAL_PATH) return false; // the journal has its own rule, below
  if (!filePath.startsWith(`${MIGRATIONS_DIR}/`)) return false;
  return filePath.endsWith('.sql') || filePath.endsWith('_snapshot.json');
}

function sameEntry(a, b) {
  if (a === undefined || b === undefined) return false;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) {
    if (a[key] !== b[key]) return false;
  }
  return true;
}

/** True when every base entry appears, unchanged, at the same index in head: an append, or no change at all. */
function journalPrefixPreserved(baseEntries, headEntries) {
  if (baseEntries.length > headEntries.length) return false;
  return baseEntries.every((entry, i) => sameEntry(entry, headEntries[i]));
}

/**
 * changes: the pull request's changed files, as `{ path, status, previousPath? }`
 *   with status one of 'added' | 'modified' | 'deleted' | 'renamed' | 'copied'
 *   (previousPath set for 'renamed' and 'copied').
 * baseJournal, headJournal: `{ entries: [...] }`, the parsed journal at the merge
 *   base and at the head.
 * Returns the offending paths, each one a violation.
 */
function findMigrationViolations({ changes, baseJournal, headJournal }) {
  const violations = [];
  for (const change of changes) {
    if (change.status === 'added' || change.status === 'copied') continue;
    const basePath = change.status === 'renamed' ? change.previousPath : change.path;
    if (!isMigrationFile(basePath)) continue;
    violations.push(basePath);
  }
  if (!journalPrefixPreserved(baseJournal.entries ?? [], headJournal.entries ?? [])) {
    violations.push(JOURNAL_PATH);
  }
  return violations;
}

function formatViolations(violations) {
  return violations.map((path) => `${path}: ${FIX}`).join('\n');
}

// git diff --name-status -M <base> <head>, parsed into findMigrationViolations' shape.
function gitChanges(mergeBase, headRef, exec) {
  const output = exec(['diff', '--name-status', '-M', mergeBase, headRef]);
  return output
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line) => {
      const [rawStatus, ...paths] = line.split('\t');
      const status = { A: 'added', M: 'modified', D: 'deleted', R: 'renamed', C: 'copied', T: 'modified' }[rawStatus[0]] ?? 'modified';
      if (status === 'renamed' || status === 'copied') {
        const [previousPath, path] = paths;
        return { status, path, previousPath };
      }
      return { status, path: paths[0] };
    });
}

function readJournalAt(ref, exec) {
  let text;
  try {
    text = exec(['show', `${ref}:${JOURNAL_PATH}`]);
  } catch {
    // A ref that never had a journal (shouldn't happen on this repo) has none to rewrite.
    return { entries: [] };
  }
  return JSON.parse(text);
}

function main(argv = process.argv.slice(2)) {
  const exec = (args) => execFileSync('git', args, { encoding: 'utf8' });
  const baseRef = argv[0] ?? process.env.MIGRATION_CHECK_BASE ?? 'origin/develop';
  const headRef = argv[1] ?? process.env.MIGRATION_CHECK_HEAD ?? 'HEAD';
  const mergeBase = exec(['merge-base', baseRef, headRef]).trim();
  const changes = gitChanges(mergeBase, headRef, exec);
  const baseJournal = readJournalAt(mergeBase, exec);
  const headJournal = readJournalAt(headRef, exec);
  const violations = findMigrationViolations({ changes, baseJournal, headJournal });
  if (violations.length > 0) {
    console.error('A migration that already exists was changed. There is no override:');
    console.error(formatViolations(violations));
    process.exitCode = 1;
    return;
  }
  console.log('No existing migration, snapshot or journal entry was changed.');
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = {
  MIGRATIONS_DIR, JOURNAL_PATH, FIX,
  isMigrationFile, journalPrefixPreserved, findMigrationViolations, formatViolations, gitChanges, readJournalAt, main,
};
