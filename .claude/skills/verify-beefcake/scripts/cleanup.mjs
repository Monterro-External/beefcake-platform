#!/usr/bin/env node
// Closes the open verification run, also one whose launch failed half-way.
// Stops the AppHost only if the run started it, then restores the database
// backup taken at launch. Never touches the evidence directory.
//   node .agents/skills/verify-beefcake/scripts/cleanup.mjs
import { copyFileSync, existsSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';
import { appHost, dbHolders, readState, run, runningAppHost, statePath } from './lib.mjs';

const s = readState();
if (!s) {
  console.log('No verification run is open. Nothing to clean up.');
  process.exit(0);
}

// The database launch backed up, whatever BEEFCAKE_DB says now.
const dbPath = s.dbPath;

if (s.startedAppHost && runningAppHost()) run('aspire', ['stop', '--apphost', appHost, '--nologo']);

// A backup exists only when this run found no AppHost running, so the
// database is the run's to put back.
if (s.backup && existsSync(s.backup)) {
  // The dev server outlives `aspire stop` by a few seconds and still has the
  // database open; copying over it then would corrupt the restore.
  for (let i = 0; i < 30 && dbHolders(dbPath); i++) await new Promise((r) => setTimeout(r, 2000));
  if (dbHolders(dbPath)) {
    console.error(`pid ${dbHolders(dbPath)} still has ${dbPath} open: not restoring. Backup left at ${s.backup}; state kept so cleanup can be run again.`);
    process.exit(1);
  }
  for (const suffix of ['-wal', '-shm']) rmSync(dbPath + suffix, { force: true });
  copyFileSync(s.backup, dbPath);
  rmSync(dirname(s.backup), { recursive: true, force: true });
  console.log(`Restored ${dbPath} from the launch backup.`);
} else if (!s.ready && !s.startedAppHost) {
  console.log('Launch stopped before it changed anything.');
} else if (!s.startedAppHost) {
  console.log('The AppHost was running before this run: left running.');
  console.log(`What the run changed stays in ${dbPath}; say so in the report.`);
}

rmSync(statePath, { force: true });
console.log(`Run ${s.runId} closed. Evidence kept in ${s.evidenceDir}`);
