#!/usr/bin/env node
// Brings the site under Aspire to a usable state and opens a verification run.
//   node .agents/skills/verify-beefcake/scripts/launch.mjs [--reset]
// --reset reseeds data/beefcake.db (small scale) before starting; only allowed
// when this run starts the AppHost, since a running site holds the file open.
// Idempotent: with a run already open it prints that run and exits.
//
// The run's state is written before the first side effect and updated after
// each, so cleanup.mjs can undo a launch that failed half-way.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import {
  appAnswersAsOwner,
  appHost,
  backupPath,
  dbHolders,
  dbPath,
  listener,
  openDb,
  port,
  read,
  readState,
  root,
  run,
  runningAppHost,
  verifyDir,
  writeState,
} from './lib.mjs';

const reset = process.argv.includes('--reset');
const open = readState();
if (open) {
  if (!open.ready) {
    console.error(`Run ${open.runId} did not finish launching. Run cleanup.mjs, then launch again.`);
    process.exit(1);
  }
  console.log(`Run ${open.runId} is already open. Evidence: ${open.evidenceDir}`);
  process.exit(0);
}

if (!existsSync(resolve(root, 'node_modules'))) run('npm', ['ci']);

const alreadyRunning = Boolean(runningAppHost());
if (alreadyRunning && reset) {
  console.error('An AppHost is already running on this checkout: --reset would replace the database under it. Stop it first or drop --reset.');
  process.exit(1);
}

const runId = new Date().toISOString().replace(/[:.]/g, '-');
const state = {
  runId,
  evidenceDir: resolve(verifyDir, runId),
  startedAppHost: false,
  backup: null,
  dbPath,
  reset,
  ready: false,
  head: read('git', ['rev-parse', '--short', 'HEAD']).trim(),
  branch: read('git', ['branch', '--show-current']).trim(),
  startedAt: new Date().toISOString(),
};
mkdirSync(state.evidenceDir, { recursive: true });
writeState(state);

const fail = (message) => {
  console.error(`${message}\nRun cleanup.mjs to undo this launch.`);
  process.exit(1);
};

if (!alreadyRunning) {
  // Before anything changes: the port must be free and nothing may hold the
  // database, or a dev server outside Aspire would have its data reset under
  // it. A dev server from a just-stopped AppHost lets go within seconds.
  for (let i = 0; i < 15 && (listener() || dbHolders()); i++) await new Promise((r) => setTimeout(r, 2000));
  if (listener()) fail(`Port ${port} is held by pid ${listener()}, not by an AppHost of this checkout. Find out what it is before killing it.`);
  if (dbHolders()) fail(`${dbPath} is open in pid ${dbHolders()}, outside an AppHost of this checkout. Find out what it is first.`);

  if (existsSync(dbPath)) {
    // SQLite's online backup: consistent in WAL mode, unlike copying the main file.
    mkdirSync(dirname(backupPath), { recursive: true });
    const db = await openDb();
    try {
      await db.backup(backupPath);
    } finally {
      db.close();
    }
    state.backup = backupPath;
    writeState(state);
  }
}
if (reset || !existsSync(dbPath)) run('npm', ['run', 'db:reset', '--', '--scale', 'small']);

if (!alreadyRunning) {
  state.startedAppHost = true;
  writeState(state);
  run('aspire', ['start', '--non-interactive', '--nologo']);
}
// The site waits for Langfuse; a first start pulls six images and migrates.
run('aspire', ['wait', 'web', '--apphost', appHost, '--timeout', '600', '--nologo']);

// Healthy in Aspire means the process answers; usable means /app renders a
// persona. The first request compiles the route, which takes a while.
const deadline = Date.now() + 180_000;
let last = { status: 0, usable: false };
while (Date.now() < deadline) {
  try {
    last = await appAnswersAsOwner();
    if (last.usable) break;
  } catch {
    // not listening yet
  }
  await new Promise((r) => setTimeout(r, 3000));
}
if (!last.usable) fail(`The site is up in Aspire but /app is not usable (last status ${last.status}). Run doctor.mjs.`);

state.ready = true;
writeState(state);
writeFileSync(resolve(state.evidenceDir, 'run.json'), JSON.stringify(state, null, 2));

console.log(`\nReady. Run ${runId} on ${state.branch} (${state.head}).`);
console.log(`Instance: ${alreadyRunning ? 'reused, not started by this run' : 'started by this run'}`);
console.log(`Evidence: ${state.evidenceDir}`);
