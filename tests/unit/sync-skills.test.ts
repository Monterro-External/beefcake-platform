import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

// scripts/sync-skills.mjs is plain Node with no types; the test names what it uses.
type Entry = { type: 'file'; bytes: Buffer; executable: boolean } | { type: 'symlink' };
type Listing = Record<string, Entry>;
type Difference = { path: string; kind: 'missing' | 'content' | 'mode' | 'extra' | 'symlink' | 'source-link' };
const { compareSkills, syncSkills } = (await import(new URL('../../scripts/sync-skills.mjs', import.meta.url).href)) as {
  compareSkills: (source: Listing, target: Listing) => Difference[];
  syncSkills: (root: string) => { untracked: string[] };
};

const file = (text: string, executable = false): Entry => ({ type: 'file', bytes: Buffer.from(text), executable });

describe('compareSkills', () => {
  it('finds nothing when .claude/skills mirrors .agents/skills byte for byte', () => {
    const skills = { 'tdd/SKILL.md': file('# TDD\n'), 'tdd/tests.md': file('tests\n') };
    expect(compareSkills(skills, { ...skills })).toEqual([]);
  });

  it('reports a file the mirror lacks as missing', () => {
    expect(compareSkills({ 'tdd/SKILL.md': file('# TDD\n') }, {})).toEqual([{ path: 'tdd/SKILL.md', kind: 'missing' }]);
  });

  it('reports a hand-edited copy as differing content', () => {
    // start-site drifted this way: the .claude copy kept October's description.
    const source = { 'start-site/SKILL.md': file('…surfaces, local Langfuse and its login).\n') };
    const target = { 'start-site/SKILL.md': file('…surfaces).\n') };
    expect(compareSkills(source, target)).toEqual([{ path: 'start-site/SKILL.md', kind: 'content' }]);
  });

  it('reports a script that lost its executable bit as a mode difference', () => {
    const source = { 'start-site/scripts/start-site.mjs': file('run()\n', true) };
    const target = { 'start-site/scripts/start-site.mjs': file('run()\n', false) };
    expect(compareSkills(source, target)).toEqual([{ path: 'start-site/scripts/start-site.mjs', kind: 'mode' }]);
  });

  it('reports a file with no source as extra', () => {
    expect(compareSkills({}, { 'old-skill/SKILL.md': file('# Old\n') })).toEqual([{ path: 'old-skill/SKILL.md', kind: 'extra' }]);
  });

  it('leaves the generated-folder README and .gitkeep alone', () => {
    expect(compareSkills({}, { 'README.md': file('Generated\n'), '.gitkeep': file('') })).toEqual([]);
  });

  it('reports a symlinked skill once, as a symlink, not as every file behind it', () => {
    const source = { 'tdd/SKILL.md': file('# TDD\n'), 'tdd/tests.md': file('tests\n') };
    expect(compareSkills(source, { tdd: { type: 'symlink' } })).toEqual([{ path: 'tdd', kind: 'symlink' }]);
  });

  it('reports a symlink in .agents/skills as a source link, never as a file to copy', () => {
    expect(compareSkills({ 'tdd/SKILL.md': { type: 'symlink' } }, {})).toEqual([{ path: 'tdd/SKILL.md', kind: 'source-link' }]);
  });

  it('fails on the one-line file a Windows checkout leaves for a symlink', () => {
    // Without core.symlinks, Git writes the link target into a plain file named tdd.
    const source = { 'tdd/SKILL.md': file('# TDD\n') };
    const target = { tdd: file('../../.agents/skills/tdd') };
    expect(compareSkills(source, target)).toEqual([
      { path: 'tdd', kind: 'extra' },
      { path: 'tdd/SKILL.md', kind: 'missing' },
    ]);
  });
});

// A Windows checkout without Developer Mode cannot create symlinks (EPERM): the
// symlink cases are skipped there rather than failing on unchanged code.
const canSymlink = (() => {
  const dir = mkdtempSync(join(tmpdir(), 'sync-skills-probe-'));
  try {
    symlinkSync(dir, join(dir, 'link'));
    return true;
  } catch {
    return false;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
})();

describe('syncSkills', () => {
  let root = '';
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  // A throwaway repository: write the files, commit the tracked ones.
  const repo = (tracked: Record<string, string>, untracked: Record<string, string> = {}) => {
    root = mkdtempSync(join(tmpdir(), 'sync-skills-'));
    const write = (files: Record<string, string>) => {
      for (const [path, text] of Object.entries(files)) {
        mkdirSync(dirname(join(root, path)), { recursive: true });
        writeFileSync(join(root, path), text);
      }
    };
    const git = (...args: string[]) => execFileSync('git', args, { cwd: root, stdio: 'ignore' });
    git('init', '-q');
    write(tracked);
    git('add', '-A');
    git('-c', 'user.name=test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'fixture');
    write(untracked);
  };
  const read = (path: string) => readFileSync(join(root, path), 'utf8');

  it('copies every source file and deletes a tracked file that has no source', () => {
    repo({ '.agents/skills/tdd/SKILL.md': '# TDD\n', '.claude/skills/old/SKILL.md': '# Old\n' });
    expect(syncSkills(root)).toEqual({ untracked: [] });
    expect(read('.claude/skills/tdd/SKILL.md')).toBe('# TDD\n');
    expect(existsSync(join(root, '.claude/skills/old'))).toBe(false);
  });

  it.skipIf(!canSymlink)('keeps an untracked personal skill and an untracked link, and reports them', () => {
    repo({ '.agents/skills/tdd/SKILL.md': '# TDD\n' }, { '.claude/skills/mine/SKILL.md': '# Mine\n' });
    symlinkSync(tmpdir(), join(root, '.claude/skills/my-link'));
    expect(syncSkills(root)).toEqual({ untracked: ['mine/SKILL.md', 'my-link'] });
    expect(read('.claude/skills/mine/SKILL.md')).toBe('# Mine\n');
    expect(lstatSync(join(root, '.claude/skills/my-link')).isSymbolicLink()).toBe(true);
  });

  it.skipIf(!canSymlink)('replaces a symlinked skill with real files', () => {
    repo({ '.agents/skills/tdd/SKILL.md': '# TDD\n', '.claude/skills/.gitkeep': '' });
    symlinkSync('../../.agents/skills/tdd', join(root, '.claude/skills/tdd'));
    syncSkills(root);
    expect(lstatSync(join(root, '.claude/skills/tdd')).isDirectory()).toBe(true);
    expect(read('.claude/skills/tdd/SKILL.md')).toBe('# TDD\n');
  });

  it('rebuilds the mirror when a source folder has become a file', () => {
    repo({ '.agents/skills/tdd/refs': 'now a file\n', '.claude/skills/tdd/refs/old.md': 'old\n' });
    syncSkills(root);
    expect(read('.claude/skills/tdd/refs')).toBe('now a file\n');
  });

  it.skipIf(!canSymlink)('refuses to copy through a symlink in .agents/skills, such as one to a local .env', () => {
    repo({ '.agents/skills/tdd/SKILL.md': '# TDD\n', '.env': 'SECRET=1\n' });
    symlinkSync('../../../.env', join(root, '.agents/skills/tdd/leak'));
    expect(() => syncSkills(root)).toThrow(/symlinks.*tdd\/leak/);
    expect(existsSync(join(root, '.claude/skills/tdd/leak'))).toBe(false);
  });

  // Windows has no executable bit to set or read (docs/agents/skills.md).
  it.skipIf(process.platform === 'win32')('restores an executable bit the copy lost', () => {
    repo({ '.agents/skills/tdd/run.sh': 'run\n', '.claude/skills/tdd/run.sh': 'run\n' });
    chmodSync(join(root, '.agents/skills/tdd/run.sh'), 0o755);
    syncSkills(root);
    expect(statSync(join(root, '.claude/skills/tdd/run.sh')).mode & 0o777).toBe(0o755);
  });

  it('rebuilds the mirror when a source folder has become a file before the old copy was committed', () => {
    repo({ '.agents/skills/tdd/refs': 'now a file\n' }, { '.claude/skills/tdd/refs/old.md': 'old\n' });
    expect(syncSkills(root)).toEqual({ untracked: [] });
    expect(read('.claude/skills/tdd/refs')).toBe('now a file\n');
  });
});

describe('node scripts/sync-skills.mjs', () => {
  let root = '';
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  // The script mirrors the repository it sits in, so each run gets its own copy.
  const run = (files: Record<string, string>, ...args: string[]) => {
    root = mkdtempSync(join(tmpdir(), 'sync-skills-cli-'));
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }
    mkdirSync(join(root, 'scripts'));
    copyFileSync(fileURLToPath(new URL('../../scripts/sync-skills.mjs', import.meta.url)), join(root, 'scripts/sync-skills.mjs'));
    execFileSync('git', ['init', '-q'], { cwd: root });
    try {
      execFileSync(process.execPath, ['scripts/sync-skills.mjs', ...args], { cwd: root, stdio: 'pipe' });
      return { status: 0, stderr: '' };
    } catch (error) {
      const { status, stderr } = error as { status: number; stderr: Buffer };
      return { status, stderr: stderr.toString() };
    }
  };

  it('--check exits 1, lists the difference and writes nothing when the mirror differs', () => {
    const result = run({ '.agents/skills/tdd/SKILL.md': '# TDD\n', '.claude/skills/tdd/SKILL.md': '# Old\n' }, '--check');
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/content +\.claude\/skills\/tdd\/SKILL\.md/);
    expect(readFileSync(join(root, '.claude/skills/tdd/SKILL.md'), 'utf8')).toBe('# Old\n');
  });

  it('--check exits 0 when the mirror matches', () => {
    expect(run({ '.agents/skills/tdd/SKILL.md': '# TDD\n', '.claude/skills/tdd/SKILL.md': '# TDD\n' }, '--check').status).toBe(0);
  });
});
