/**
 * `npm run intent:reading -- add` takes the drafts file a person completed by
 * hand (BCPLA-107). A draft's source day must be a real calendar day: a typo
 * like 2026-13-45 is refused with the day named, and nothing reaches the
 * phrase set.
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { type CliDeps, PHRASES_FILE, main } from '@/intent-reading/cli';

const dir = mkdtempSync(join(tmpdir(), 'intent-reading-add-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function draft(source: string) {
  return {
    traceId: 'trace-1',
    labels: ['wrong-intent'],
    answered: null,
    outcome: null,
    lang: 'sv',
    kind: 'full',
    text: 'frys Sara Lind',
    expect: 'freeze-membership',
    // Left open, so a draft that got past the date check would still not be added.
    mustPass: null,
    source,
  };
}

function run(argv: readonly string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const deps: CliDeps = {
    env: {},
    stdout: (text) => void out.push(text),
    stderr: (text) => void err.push(text),
    now: () => new Date('2026-12-02T09:00:00.000Z'),
    langfuse: () => null,
  };
  return main(argv, deps).then((code) => ({ code, out: out.join(''), err: err.join('') }));
}

describe('adding completed drafts to the phrase set', () => {
  it('refuses a draft whose source is not a real day, naming the day', async () => {
    const file = join(dir, 'impossible-day.json');
    writeFileSync(file, JSON.stringify([draft('2026-13-45')]));
    const before = readFileSync(PHRASES_FILE, 'utf8');

    const { code, err } = await run(['add', file]);

    expect(code).toBe(1);
    expect(err).toContain('2026-13-45');
    expect(err).toContain('not a real day');
    expect(readFileSync(PHRASES_FILE, 'utf8')).toBe(before);
  });

  it('refuses 29 February outside a leap year', async () => {
    const file = join(dir, 'no-leap-day.json');
    writeFileSync(file, JSON.stringify([draft('2026-02-29')]));

    const { code, err } = await run(['add', file]);

    expect(code).toBe(1);
    expect(err).toContain('2026-02-29');
  });

  it('takes a real day, the leap day included, past the date check to the completeness check', async () => {
    const file = join(dir, 'leap-day.json');
    writeFileSync(file, JSON.stringify([draft('2028-02-29')]));

    const { err } = await run(['add', file]);

    expect(err).not.toContain('not a real day');
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual([{ ...draft('2028-02-29'), reason: 'Set mustPass.' }]);
  });
});
