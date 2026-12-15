// Shared by launch, doctor and cleanup. Paths are resolved from the repo root,
// so the scripts work from any working directory.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import Database from 'better-sqlite3';

export const root = resolve(import.meta.dirname, '../../../..');
export const appHost = resolve(root, 'aspire-apphost/apphost.mts');
export const dbPath = resolve(root, process.env.BEEFCAKE_DB ?? 'data/beefcake.db');
export const verifyDir = resolve(root, 'data/verify');
export const statePath = resolve(verifyDir, '.state.json');
export const backupPath = resolve(verifyDir, '.backup/beefcake.db');
// The site's port, one source for the scripts and playwright.verify.config.ts.
// It must match the web endpoint in aspire-apphost/apphost.mts.
export const port = JSON.parse(readFileSync(resolve(import.meta.dirname, '../site.json'), 'utf8')).port;
export const baseURL = `http://127.0.0.1:${port}`;

// Aspire spawns `npm run dev`; keep it on the node running this script.
export const env = { ...process.env, PATH: `${dirname(process.execPath)}:${process.env.PATH}` };

export const run = (cmd, args) => execFileSync(cmd, args, { cwd: root, env, stdio: 'inherit' });
export const read = (cmd, args) => execFileSync(cmd, args, { cwd: root, env, encoding: 'utf8' });

function aspireJson(args) {
  const out = read('aspire', [...args, '--format', 'Json', '--nologo']);
  return JSON.parse(out.slice(out.search(/[[{]/)));
}

/** This repo's AppHost if it is running; another checkout's AppHost does not count. */
export const runningAppHost = () =>
  aspireJson(['ps']).find((a) => a.appHostPath === appHost && a.status === 'running');

export const resource = (name) =>
  aspireJson(['describe', '--apphost', appHost]).resources.find((r) => r.displayName === name);

export const readState = () => (existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) : null);
export const writeState = (state) => writeFileSync(statePath, JSON.stringify(state, null, 2));

/** The pid listening on the site's port, or ''. */
export function listener() {
  try {
    return read('lsof', ['-nP', `-tiTCP:${port}`, '-sTCP:LISTEN']).trim().split('\n')[0] ?? '';
  } catch {
    return '';
  }
}

/** Pids that have the database open, or ''. */
export function dbHolders() {
  try {
    return read('lsof', ['-t', dbPath]).trim();
  } catch {
    return '';
  }
}

/** The first owner at Puls Träning, as `personaFor('owner', 'Puls Träning')` picks one. */
export function ownerUserId() {
  const db = new Database(dbPath, { readonly: true });
  try {
    return db
      .prepare(
        `select u.id from users u join tenants t on t.id = u.tenant_id
          where u.role = 'owner' and t.name = 'Puls Träning' order by u.id limit 1`,
      )
      .pluck()
      .get();
  } finally {
    db.close();
  }
}

/** GET /app as that owner. Usable means the page renders the owner in the banner, not just a 200. */
export async function appAnswersAsOwner() {
  const userId = ownerUserId();
  const res = await fetch(`${baseURL}/app`, { headers: { cookie: `beefcake_dev_persona=${userId}` } });
  const html = await res.text();
  // React splits "Erik Nyström · Owner" with <!-- --> markers.
  return { status: res.status, usable: res.status === 200 && /·\s*(<!-- -->)?Owner</.test(html) };
}
