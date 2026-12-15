#!/usr/bin/env node
// Closes the open verification run. Stops the AppHost only if the run started
// it, then restores the database backup taken at launch. Never touches the
// evidence directory.
//   node .agents/skills/verify-beefcake/scripts/cleanup.mjs
import { copyFileSync, existsSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';
import { appHost, dbPath, read, readState, run, statePath } from './lib.mjs';

const s = readState();
if (!s) {
  console.log('No verification run is open. Nothing to clean up.');
  process.exit(0);
}

if (s.startedAppHost) {
  run('aspire', ['stop', '--apphost', appHost, '--nologo']);
  // The dev server outlives `aspire stop` by a few seconds and still has the
  // database open; copying over it then would corrupt the restore.
  const holders = () => {
    try {
      return read('lsof', ['-t', dbPath]).trim();
    } catch {
      return '';
    }
  };
  for (let i = 0; i < 30 && holders(); i++) await new Promise((r) => setTimeout(r, 2000));
  if (holders()) {
    console.error(`pid ${holders()} still has ${dbPath} open: not restoring. Backup left at ${s.backup}; state kept so cleanup can be run again.`);
    process.exit(1);
  }
  if (s.backup && existsSync(s.backup)) {
    for (const suffix of ['-wal', '-shm']) rmSync(dbPath + suffix, { force: true });
    copyFileSync(s.backup, dbPath);
    rmSync(dirname(s.backup), { recursive: true, force: true });
    console.log(`Restored ${dbPath} from the launch backup.`);
  }
} else {
  console.log('The AppHost was running before this run: left running.');
  console.log(`What the run changed stays in ${dbPath}; say so in the report.`);
}

rmSync(statePath, { force: true });
console.log(`Run ${s.runId} closed. Evidence kept in ${s.evidenceDir}`);
