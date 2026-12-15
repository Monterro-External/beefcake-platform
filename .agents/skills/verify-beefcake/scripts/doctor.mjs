#!/usr/bin/env node
// Read-only: is the site under Aspire worth driving?
//   node .agents/skills/verify-beefcake/scripts/doctor.mjs
// Exit 0 when every check passes, 1 otherwise. Changes nothing.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import Database from 'better-sqlite3';
import { appAnswersAsOwner, dbPath, listener, port, read, readState, resource, root, runningAppHost } from './lib.mjs';

const results = [];
const check = async (name, fn) => {
  try {
    const detail = await fn();
    results.push([true, name, detail ?? '']);
  } catch (e) {
    results.push([false, name, e instanceof Error ? e.message : String(e)]);
  }
};
const fail = (msg) => {
  throw new Error(msg);
};

await check('AppHost of this checkout is running', () => {
  const a = runningAppHost();
  if (!a) fail('no running AppHost for aspire-apphost/apphost.mts in this checkout; run launch.mjs');
  return `pid ${a.appHostPid ?? a.pid ?? '?'}`;
});

let webPid = null;
await check('web resource is Running and Healthy', () => {
  if (!runningAppHost()) fail('skipped: no AppHost');
  const web = resource('web');
  if (!web) fail('no web resource');
  if (web.state !== 'Running' || web.healthStatus !== 'Healthy') fail(`${web.state} / ${web.healthStatus}`);
  if (web.properties?.['executable.workDir'] !== root) fail(`serves ${web.properties?.['executable.workDir']}, not ${root}`);
  webPid = String(web.properties?.['executable.pid'] ?? '');
  return `INTENT_ENGINE=${web.environment?.INTENT_ENGINE ?? '?'}`;
});

await check(`port ${port} is served by Aspire's web process`, () => {
  const pid = listener();
  if (!pid) fail(`nothing listens on :${port}`);
  const cwd = execFileSync('lsof', ['-a', '-p', pid, '-d', 'cwd', '-Fn'], { encoding: 'utf8' })
    .split('\n')
    .find((l) => l.startsWith('n'))
    ?.slice(1);
  if (cwd !== root) fail(`pid ${pid} runs in ${cwd}`);
  // A dev server left over from an earlier AppHost also runs here: require
  // the listener to descend from the web resource's process.
  for (let p = pid; p && p !== '1'; p = execFileSync('ps', ['-o', 'ppid=', '-p', p], { encoding: 'utf8' }).trim()) {
    if (p === webPid) return `pid ${pid}, under web pid ${webPid}`;
  }
  fail(`pid ${pid} is not under the web resource (pid ${webPid || 'unknown'}): an orphaned dev server?`);
});

await check('database is seeded', () => {
  if (!existsSync(dbPath)) fail(`${dbPath} is missing`);
  const db = new Database(dbPath, { readonly: true });
  try {
    const today = db.prepare('select today from seed_meta').pluck().get();
    const tenants = db.prepare('select count(*) from tenants').pluck().get();
    return `seeded today ${today}, ${tenants} tenants`;
  } finally {
    db.close();
  }
});

await check('/app renders the Puls Träning owner', async () => {
  const r = await appAnswersAsOwner();
  if (!r.usable) fail(`status ${r.status}, no owner in the banner`);
  return 'status 200';
});

await check('checkout', () => {
  const branch = read('git', ['branch', '--show-current']).trim();
  const head = read('git', ['rev-parse', '--short', 'HEAD']).trim();
  const dirty = read('git', ['status', '--porcelain', '--untracked-files=no']).trim() ? ', uncommitted changes' : '';
  return `${branch} ${head}${dirty}`;
});

await check('verification run', () => {
  const s = readState();
  if (!s) return 'none open (launch.mjs opens one)';
  if (!s.ready) fail(`${s.runId} did not finish launching; run cleanup.mjs`);
  return `${s.runId}, instance ${s.startedAppHost ? 'started by the run' : 'reused'}, evidence ${s.evidenceDir}`;
});

for (const [ok, name, detail] of results) console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`);
process.exit(results.every(([ok]) => ok) ? 0 : 1);
