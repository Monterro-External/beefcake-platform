#!/usr/bin/env node
// Brings the site under Aspire to a usable state and opens a verification run.
//   node .agents/skills/verify-beefcake/scripts/launch.mjs [--reset]
// --reset reseeds data/beefcake.db (small scale) before starting; only allowed
// when this run starts the AppHost, since a running site holds the file open.
// Idempotent: with a run already open it prints that run and exits.
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import {
  appAnswersAsOwner,
  appHost,
  backupPath,
  dbPath,
  read,
  readState,
  root,
  run,
  runningAppHost,
  statePath,
  verifyDir,
} from './lib.mjs';

const reset = process.argv.includes('--reset');
const open = readState();
if (open) {
  console.log(`Run ${open.runId} is already open. Evidence: ${open.evidenceDir}`);
  process.exit(0);
}

if (!existsSync(resolve(root, 'node_modules'))) run('npm', ['ci']);

const alreadyRunning = Boolean(runningAppHost());
if (alreadyRunning && reset) {
  console.error('An AppHost is already running on this checkout: --reset would replace the database under it. Stop it first or drop --reset.');
  process.exit(1);
}

let backup = null;
if (!alreadyRunning && existsSync(dbPath)) {
  // Restored by cleanup, so the run leaves the database as it found it.
  mkdirSync(dirname(backupPath), { recursive: true });
  copyFileSync(dbPath, backupPath);
  backup = backupPath;
}
if (reset || !existsSync(dbPath)) run('npm', ['run', 'db:reset', '--', '--scale', 'small']);

if (!alreadyRunning) {
  // A dev server from a just-stopped AppHost can hold :3000 for a few seconds;
  // starting over it would leave Aspire healthy while the old server answers.
  const listener = () => {
    try {
      return read('lsof', ['-nP', '-tiTCP:3000', '-sTCP:LISTEN']).trim();
    } catch {
      return '';
    }
  };
  for (let i = 0; i < 15 && listener(); i++) await new Promise((r) => setTimeout(r, 2000));
  if (listener()) {
    console.error(`Port 3000 is held by pid ${listener()}, not by an AppHost of this checkout. Find out what it is before killing it.`);
    process.exit(1);
  }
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
if (!last.usable) {
  console.error(`The site is up in Aspire but /app is not usable (last status ${last.status}). Run doctor.mjs.`);
  process.exit(1);
}

const runId = new Date().toISOString().replace(/[:.]/g, '-');
const evidenceDir = resolve(verifyDir, runId);
mkdirSync(evidenceDir, { recursive: true });
const state = {
  runId,
  evidenceDir,
  startedAppHost: !alreadyRunning,
  backup,
  reset,
  head: read('git', ['rev-parse', '--short', 'HEAD']).trim(),
  branch: read('git', ['branch', '--show-current']).trim(),
  startedAt: new Date().toISOString(),
};
writeFileSync(statePath, JSON.stringify(state, null, 2));
writeFileSync(resolve(evidenceDir, 'run.json'), JSON.stringify(state, null, 2));

console.log(`\nReady. Run ${runId} on ${state.branch} (${state.head}).`);
console.log(`Instance: ${alreadyRunning ? 'reused, not started by this run' : 'started by this run'}`);
console.log(`Evidence: ${evidenceDir}`);
