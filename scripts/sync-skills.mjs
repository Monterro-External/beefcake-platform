#!/usr/bin/env node
// Mirrors .agents/skills/ (the one home for skills) into .claude/skills/ as real
// files, because Claude Code reads only .claude/skills/ and a symlink is a
// one-line text file on a Windows checkout (BCPLA-125, docs/agents/skills.md).
// It sits in scripts/, not .github/scripts/ (CommonJS, CI-only), because the
// pre-commit hook runs it too; it is ESM with no dependencies so it runs before `npm ci`.
//
//   node scripts/sync-skills.mjs          write the mirror
//   node scripts/sync-skills.mjs --check  write nothing; exit 1 on any difference
import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const folders = (root) => ({ source: join(root, '.agents', 'skills'), target: join(root, '.claude', 'skills') });

/** Files of .claude/skills that are not skills and have no source. */
export const OWN_FILES = ['README.md', '.gitkeep'];

/**
 * Compares two skill listings, each a map from a path relative to its skills
 * folder to `{ type: 'file', bytes, executable }` or `{ type: 'symlink' }`.
 * A symlink in the mirror is reported once; the files behind it are not.
 * A symlink in the source is `source-link`: the sync never copies through one,
 * since its target can be any file on the machine, such as a local `.env`.
 * @returns {{ path: string, kind: 'missing' | 'content' | 'mode' | 'extra' | 'symlink' | 'source-link' }[]}
 */
export function compareSkills(source, target) {
  const differences = [];
  const links = Object.keys(target).filter((path) => target[path].type === 'symlink');
  const behindLink = (path) => links.some((link) => path === link || path.startsWith(`${link}/`));

  for (const link of links) differences.push({ path: link, kind: 'symlink' });
  for (const [path, want] of Object.entries(source)) {
    if (want.type === 'symlink') {
      differences.push({ path, kind: 'source-link' });
      continue;
    }
    if (behindLink(path)) continue;
    const have = target[path];
    if (!have) differences.push({ path, kind: 'missing' });
    else if (!have.bytes.equals(want.bytes)) differences.push({ path, kind: 'content' });
    else if (have.executable !== want.executable) differences.push({ path, kind: 'mode' });
  }
  for (const [path, have] of Object.entries(target)) {
    if (have.type === 'file' && !(path in source) && !OWN_FILES.includes(path)) differences.push({ path, kind: 'extra' });
  }
  return differences.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** Lists every file under `dir`. A symlink is listed, never followed. */
function readListing(dir) {
  const listing = {};
  const walk = (path) => {
    for (const name of readdirSync(path)) {
      const full = join(path, name);
      const key = relative(dir, full).split(sep).join('/');
      const stats = lstatSync(full);
      if (stats.isSymbolicLink()) listing[key] = { type: 'symlink' };
      else if (stats.isDirectory()) walk(full);
      else listing[key] = { type: 'file', bytes: readFileSync(full), executable: (stats.mode & 0o100) !== 0 };
    }
  };
  walk(dir);
  return listing;
}

/** Paths under .claude/skills that git tracks, relative to that folder. */
function trackedInTarget(root) {
  const out = execFileSync('git', ['ls-files', '-z', '--', '.claude/skills'], { cwd: root, encoding: 'utf8' });
  return new Set(out.split('\0').filter(Boolean).map((path) => path.slice('.claude/skills/'.length)));
}

/** Removes folders left empty under .claude/skills, deepest first. */
function removeEmptyFolders(dir) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (lstatSync(full).isDirectory()) {
      removeEmptyFolders(full);
      if (readdirSync(full).length === 0) rmdirSync(full);
    }
  }
}

/** The differences between the two folders of the repository at `root`. */
export function checkSkills(root = ROOT) {
  const { source, target } = folders(root);
  return compareSkills(readListing(source), readListing(target));
}

/**
 * Rewrites .claude/skills under `root` to mirror .agents/skills.
 * @returns {{ untracked: string[] }} paths with no source that git does not track, left alone
 */
export function syncSkills(root = ROOT) {
  const { source, target } = folders(root);
  mkdirSync(target, { recursive: true });
  const tracked = trackedInTarget(root);
  const sourceListing = readListing(source);
  const sourceLinks = Object.keys(sourceListing).filter((path) => sourceListing[path].type === 'symlink');
  if (sourceLinks.length > 0) {
    throw new Error(`.agents/skills/ holds symlinks, which the sync never copies through: ${sourceLinks.join(', ')}`);
  }
  const sourcePaths = Object.keys(sourceListing);
  // A file where the source has a folder, such as a Windows checkout's stand-in
  // for a symlink, or a file inside a folder where the source now has a file, is
  // never a personal skill: it goes whether git tracks it or not.
  const blocksFolder = (path) => sourcePaths.some((each) => each.startsWith(`${path}/`));
  const blocksFile = (path) => sourcePaths.some((each) => path.startsWith(`${each}/`));
  const hasSource = (path) => sourcePaths.includes(path) || blocksFolder(path) || blocksFile(path);
  const untracked = [];
  // Links and tracked files with no source go first, so a folder can take their place.
  // An untracked link or file with no source is someone's own: report it, never delete.
  for (const { path, kind } of checkSkills(root)) {
    if (kind !== 'symlink' && kind !== 'extra') continue;
    if (tracked.has(path) || hasSource(path)) rmSync(join(target, path));
    else untracked.push(path);
  }
  // Before copying: a source file may now sit where the mirror had a folder.
  removeEmptyFolders(target);
  for (const { path, kind } of checkSkills(root)) {
    if (kind !== 'missing' && kind !== 'content' && kind !== 'mode') continue;
    const from = join(source, path);
    const to = join(target, path);
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(from, to);
    chmodSync(to, statSync(from).mode & 0o777);
  }
  return { untracked };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes('--check')) {
    const differences = checkSkills();
    if (differences.length > 0) {
      console.error('.claude/skills/ does not mirror .agents/skills/:');
      for (const { path, kind } of differences) {
        console.error(`  ${kind.padEnd(11)} ${kind === 'source-link' ? '.agents' : '.claude'}/skills/${path}`);
      }
      console.error('Edit skills under .agents/skills/, then run `npm run skills:sync` (docs/agents/skills.md).');
      process.exitCode = 1;
    }
  } else {
    try {
      for (const path of syncSkills().untracked) {
        console.warn(`left alone, not tracked by git: .claude/skills/${path} (personal skills belong in ~/.claude/skills/)`);
      }
    } catch (error) {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 1;
    }
  }
}
