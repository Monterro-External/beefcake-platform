import { describe, expect, it } from 'vitest';

// scripts/sync-skills.mjs is plain Node with no types; the test names what it uses.
type Entry = { type: 'file'; bytes: Buffer; executable: boolean } | { type: 'symlink' };
type Listing = Record<string, Entry>;
type Difference = { path: string; kind: 'missing' | 'content' | 'mode' | 'extra' | 'symlink' };
const { compareSkills } = (await import(new URL('../../scripts/sync-skills.mjs', import.meta.url).href)) as {
  compareSkills: (source: Listing, target: Listing) => Difference[];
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
