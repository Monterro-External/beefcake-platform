/**
 * Measuring a candidate version beside the pinned one (BCPLA-114):
 * `npm run intent:measure -- --candidate decide=<version>` and/or
 * `--candidate read=<version>`. The candidate is asked for that run only, the
 * summary sets it beside the last measurement of the pinned versions, and the
 * intent box never uses it (ADR-0010).
 *
 * Nothing here reaches a vendor: the live clients get an injected `fetch`, and
 * the command runs against the deterministic fake or a scripted ask.
 */

import { copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { PlainDate } from '@/domain/dates';
import { candidateFileName, candidateVersions, isCandidateFileName, parseCandidate } from '@/domain/intent-candidate';
import type { DecisionQuestions } from '@/domain/intents';
import {
  type IntentEngine,
  GRUNDEN_MODEL,
  JEV_MODEL,
  createCandidateIntentEngine,
  createFakeIntentEngine,
  createIntegrations,
  createLiveIntentEngine,
  observeIntentEngine,
} from '@/integrations';
import { type CliDeps, latestMeasurement, main, parseArgs, pinnedMeasurement } from '@/intent-measure/cli';
import type { MeasuredAsk, MeasuredCall } from '@/intent-measure/run';

const PINNED = { decide: 'jev-1.14.0', read: 'deepseek-v4.1-flash-1017' };
const DAY = '2026-12-02' as PlainDate;

describe('a candidate version on the command line', () => {
  it('names the decision model, the generative model, or both', () => {
    expect(parseArgs(['--candidate', 'decide=jev-1.15.0'])).toMatchObject({ candidate: { decide: 'jev-1.15.0' } });
    expect(parseArgs(['--candidate', 'read=deepseek-v4.2-flash-0201', '--candidate', 'decide=jev-1.15.0'])).toMatchObject({
      candidate: { decide: 'jev-1.15.0', read: 'deepseek-v4.2-flash-0201' },
    });
  });

  it('is no candidate when left out: the pinned versions are measured', () => {
    expect(parseArgs([])).toMatchObject({ candidate: {} });
  });

  it.each([
    ['no model', ['--candidate', 'jev-1.15.0']],
    ['a model that is neither decide nor read', ['--candidate', 'write=jev-1.15.0']],
    ['no version', ['--candidate', 'decide=']],
    ['no value at all', ['--candidate']],
    ['the same model twice', ['--candidate', 'decide=jev-1.15.0', '--candidate', 'decide=jev-1.16.0']],
    ['a version with a space in it', ['--candidate', 'decide=jev 1.15']],
  ])('is refused with %s', (_case, argv) => {
    expect(parseArgs(argv)).toHaveProperty('error');
  });

  it('replaces only the versions it names', () => {
    expect(candidateVersions(PINNED, { decide: 'jev-1.15.0' })).toEqual({ decide: 'jev-1.15.0', read: PINNED.read });
    expect(candidateVersions(PINNED, { read: 'deepseek-v4.2' })).toEqual({ decide: PINNED.decide, read: 'deepseek-v4.2' });
    expect(parseCandidate(['decide=jev-1.15.0', 'read=deepseek-v4.2'])).toEqual({ decide: 'jev-1.15.0', read: 'deepseek-v4.2' });
  });

  it('is committed with "candidate" and both the candidate and the pinned versions in its file name', () => {
    const name = candidateFileName(DAY, PINNED, { decide: 'jev-1.15.0', read: PINNED.read }, 'Cheaper Jev');
    expect(name).toBe(
      '2026-12-02-candidate-jev-1.15.0-deepseek-v4.1-flash-1017-vs-jev-1.14.0-deepseek-v4.1-flash-1017-cheaper-jev.json',
    );
    expect(isCandidateFileName(name)).toBe(true);
    expect(isCandidateFileName('2026-12-02-jev-1.14.0-deepseek-v4.1-flash-1017.json')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// The engines: only the measurement can ask for a candidate
// ---------------------------------------------------------------------------

const KEYS = { typesafeKey: 'ts-test-key', grundenKey: 'gr-test-key' };
const QUESTIONS: DecisionQuestions = { on_topic: { type: 'yes_no', instructions: 'Is this about running a gym?' } };
const JEV_BODY = { answers: { on_topic: { type: 'noul', noul: 0.97 } }, usage: { input_tokens: 212 } };
const GRUNDEN_BODY = { choices: [{ index: 0, message: { role: 'assistant', content: '{"name": null}' } }], usage: { total_tokens: 87 } };

function recordingFetch() {
  const models: unknown[] = [];
  const send = (url: string, init: RequestInit): Promise<Response> => {
    models.push((JSON.parse(String(init.body)) as { model: unknown }).model);
    const body = url.includes('typesafe') ? JEV_BODY : GRUNDEN_BODY;
    return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } }));
  };
  return { models, send };
}

async function askBoth(engine: IntentEngine): Promise<void> {
  await engine.decide({ text: 'freeze sara', questions: QUESTIONS });
  await engine.read({ text: 'freeze sara', details: { name: 'a name' } });
}

describe('the live engine for a candidate version', () => {
  it('asks the vendors for the candidate version and says which versions it runs', async () => {
    const { models, send } = recordingFetch();
    const engine = createCandidateIntentEngine({ ...KEYS, fetch: send }, { decide: 'jev-1.15.0' });
    expect(engine.versions).toEqual({ decide: 'jev-1.15.0', read: GRUNDEN_MODEL });
    await askBoth(engine);
    expect(models).toEqual(['jev-1.15.0', GRUNDEN_MODEL]);
  });

  it('leaves the pinned engine asking for the pinned versions', async () => {
    createCandidateIntentEngine(KEYS, { decide: 'jev-1.15.0', read: 'deepseek-v4.2' });
    const { models, send } = recordingFetch();
    await askBoth(createLiveIntentEngine({ ...KEYS, fetch: send }));
    expect(models).toEqual([JEV_MODEL, GRUNDEN_MODEL]);
  });
});

describe('the ask route and a candidate version', () => {
  const LIVE = { INTENT_ENGINE: 'live', TYPESAFE_API_KEY: 'ts-test-key', GRUNDEN_API_KEY: 'gr-test-key' };

  it('can not be given one: the integrations it builds its engine from read no candidate from the environment or the options', () => {
    const env = {
      ...LIVE,
      INTENT_CANDIDATE: 'decide=jev-1.15.0',
      INTENT_CANDIDATE_DECIDE: 'jev-1.15.0',
      CANDIDATE: 'decide=jev-1.15.0',
      JEV_MODEL: 'jev-1.15.0',
      GRUNDEN_MODEL: 'deepseek-v4.2',
    };
    expect(createIntegrations({ env }).intent.versions).toEqual({ decide: JEV_MODEL, read: GRUNDEN_MODEL });
    // @ts-expect-error The integrations take no candidate: only `npm run intent:measure` builds a candidate engine.
    const given = createIntegrations({ env: LIVE, candidate: { decide: 'jev-1.15.0' } });
    expect(given.intent.versions).toEqual({ decide: JEV_MODEL, read: GRUNDEN_MODEL });
  });

  it('reaches no code that builds a candidate engine: only the measurement does', () => {
    const users = (readdirSync('src', { recursive: true }) as string[])
      .filter((file) => /\.tsx?$/.test(file))
      .map((file) => join('src', file).replaceAll('\\', '/'))
      .filter((file) => readFileSync(file, 'utf8').includes('createCandidateIntentEngine'));
    expect(users.sort()).toEqual(['src/integrations/index.ts', 'src/integrations/intent/live-engine.ts', 'src/intent-measure/cli.ts']);
    // The index only re-exports it; the engine the integrations build is pinned.
    const index = readFileSync('src/integrations/index.ts', 'utf8');
    expect(index.match(/createCandidateIntentEngine/g)).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// npm run intent:measure -- --candidate
// ---------------------------------------------------------------------------

/** Each phrase asked of the engine the command chose. The candidate `fake-next` opens a card for one nonsense phrase. */
function engineAsk(engine: IntentEngine): { readonly ask: MeasuredAsk } {
  return {
    ask: async (text) => {
      const calls: MeasuredCall[] = [];
      const observed = observeIntentEngine(engine, ({ text: _text, ...call }) => void calls.push(call));
      await observed.decide({ text, questions: QUESTIONS });
      const card = engine.versions.decide === 'fake-next' && text === 'asdf qwer' ? 'find-member' : null;
      return { ok: true, answer: { firstCard: card, typed: [] }, cards: [], calls };
    },
  };
}

function deps(overrides: Partial<CliDeps> = {}): CliDeps & { readonly said: string[]; readonly printed: string[]; readonly reached: string[] } {
  const said: string[] = [];
  const printed: string[] = [];
  const reached: string[] = [];
  return {
    said,
    printed,
    reached,
    env: {},
    stdout: (text) => void printed.push(text),
    stderr: (text) => void said.push(text),
    engine: () => {
      reached.push('engine');
      return { ...createFakeIntentEngine(), versions: PINNED };
    },
    log: () => null,
    ask: (engine) => {
      reached.push('ask');
      return engineAsk(engine);
    },
    today: () => DAY,
    pause: () => Promise.resolve(),
    fake: () => createFakeIntentEngine(),
    ...overrides,
  };
}

const on = (day: string): { readonly today: () => PlainDate } => ({ today: () => day as PlainDate });

describe('npm run intent:measure -- --candidate', () => {
  const dirs: string[] = [];
  const dir = (): string => {
    const made = mkdtempSync(join(tmpdir(), 'beefcake-intent-candidate-'));
    dirs.push(made);
    return made;
  };
  afterEach(() => {
    for (const made of dirs.splice(0)) rmSync(made, { recursive: true, force: true });
  });

  it('never makes a candidate result the baseline for the next comparison', async () => {
    const out = dir();
    const run = deps();
    await main(['--fake', '--out', out, '--runs', '1'], { ...run, ...on('2026-12-04') });
    await main(['--fake', '--out', out, '--runs', '1', '--candidate', 'decide=fake-next'], { ...run, ...on('2026-12-05') });
    expect(existsSync(join(out, '2026-12-05-candidate-fake-next-fake-vs-fake-fake.json'))).toBe(true);
    expect(latestMeasurement(out)?.file).toBe('2026-12-04-fake-fake.json');

    // Not even when renamed: the result itself says it is a candidate's.
    copyFileSync(join(out, '2026-12-05-candidate-fake-next-fake-vs-fake-fake.json'), join(out, '2026-12-05-renamed.json'));
    expect(latestMeasurement(out)?.file).toBe('2026-12-04-fake-fake.json');

    await main(['--fake', '--out', out, '--runs', '1'], { ...run, ...on('2026-12-06') });
    const next = JSON.parse(readFileSync(join(out, '2026-12-06-fake-fake.json'), 'utf8')) as {
      comparison: { previous: string | null };
      candidate: unknown;
    };
    expect(next.comparison.previous).toBe('2026-12-04-fake-fake.json');
    expect(next.candidate).toBeNull();
  });

  it('prints the pinned and the candidate result side by side, against the fake', async () => {
    const out = dir();
    const run = deps();
    await main(['--fake', '--out', out, '--runs', '1'], { ...run, ...on('2026-12-04') });
    const code = await main(['--fake', '--out', out, '--runs', '1', '--candidate', 'decide=fake-next'], { ...run, ...on('2026-12-05') });
    expect([0, 2]).toContain(code);

    const printed = run.printed.join('');
    const summary = readFileSync(join(out, '2026-12-05-candidate-fake-next-fake-vs-fake-fake.md'), 'utf8');
    expect(printed).toContain(summary);
    expect(summary).toContain('## Candidate beside the pinned versions');
    expect(summary).toContain('Pinned measurement: `2026-12-04-fake-fake.json`, measured 2026-12-04.');
    expect(summary).toContain(
      '| Language | Figure | Pinned: decision `fake`, generative `fake` | Candidate: decision `fake-next`, generative `fake` |',
    );
    for (const lang of ['sv', 'no', 'fi', 'da', 'en']) {
      expect(summary).toMatch(
        new RegExp(`\\| ${lang} \\| Right intent first \\(full phrases\\) \\| [\\d.]+% \\([\\d.]+% to [\\d.]+%\\) \\| [\\d.]+% \\([\\d.]+% to [\\d.]+%\\) \\|`),
      );
      expect(summary).toMatch(new RegExp(`\\| ${lang} \\| Wrong cards \\| [\\d.]+% \\(.+\\) \\| [\\d.]+% \\(.+\\) \\|`));
      expect(summary).toMatch(new RegExp(`\\| ${lang} \\| Bar \\| (met|not met).* \\| (met|not met).* \\|`));
    }
    // The candidate opened a card for a nonsense phrase: a must-pass failure and a regression against the pinned run.
    expect(summary).toMatch(/\| all \| Must-pass phrases wrong \| 0 of \d+ \| 1 of \d+ \|/);
    expect(summary).toContain('| en | Must-pass phrases wrong | 0 | 1 |');
    expect(summary).toContain('| sv | Must-pass phrases wrong | 0 | 0 |');
    expect(summary).toContain('| all | Regressions against the pinned | n/a | 1 |');
    expect(summary).toContain('| en | Regressions against the pinned | n/a | 1 |');
    // Time and cost per model: the fake is priced, the candidate version is not.
    expect(summary).toMatch(/\| all \| Decision model p50 \/ p95 ms \| \d+ \/ \d+ \| \d+ \/ \d+ \|/);
    expect(summary).toMatch(/\| all \| Decision model cost per 1,000 asks \| \d+\.\d{4} USD\* \| n\/a \|/);
    expect(summary).toMatch(/\| sv \| Decision model p50 \/ p95 ms \| \d+ \/ \d+ \| \d+ \/ \d+ \|/);
    expect(summary).toContain('The intent box only ever asks the pinned versions');
  });

  it('compares the candidate with the pinned measurement phrase by phrase', async () => {
    const out = dir();
    const run = deps();
    await main(['--fake', '--out', out, '--runs', '1'], { ...run, ...on('2026-12-04') });
    await main(['--fake', '--out', out, '--runs', '1', '--candidate', 'decide=fake-next'], { ...run, ...on('2026-12-05') });
    const written = JSON.parse(readFileSync(join(out, '2026-12-05-candidate-fake-next-fake-vs-fake-fake.json'), 'utf8')) as {
      versions: unknown;
      comparison: { previous: string | null; regressions: { text: string }[] };
      candidate: { pinned: unknown; against: { file: string; day: string } };
    };
    expect(written.versions).toEqual({ decide: 'fake-next', read: 'fake' });
    expect(written.candidate.pinned).toEqual({ decide: 'fake', read: 'fake' });
    expect(written.candidate.against).toMatchObject({ file: '2026-12-04-fake-fake.json', day: '2026-12-04' });
    expect(written.comparison.previous).toBe('2026-12-04-fake-fake.json');
    expect(written.comparison.regressions.map((ref) => ref.text)).toEqual(['asdf qwer']);
  });

  it('sets the candidate beside the latest measurement of the pinned versions, not of others', async () => {
    const out = dir();
    const run = deps();
    await main(['--fake', '--out', out, '--runs', '1'], { ...run, ...on('2026-12-04') });
    const pinned = JSON.parse(readFileSync(join(out, '2026-12-04-fake-fake.json'), 'utf8')) as Record<string, unknown>;
    writeFileSync(join(out, '2026-12-08-other.json'), JSON.stringify({ ...pinned, day: '2026-12-08', versions: PINNED }));

    expect(pinnedMeasurement(out, { decide: 'fake', read: 'fake' })).toMatchObject({
      file: '2026-12-04-fake-fake.json',
      day: '2026-12-04',
      versions: { decide: 'fake', read: 'fake' },
    });
    expect(pinnedMeasurement(out, PINNED)?.file).toBe('2026-12-08-other.json');
    expect(pinnedMeasurement(out, { decide: 'jev-0.1', read: 'fake' })).toBeNull();
  });

  it('refuses, before anything is asked, with no measurement of the pinned versions to set it beside', async () => {
    const run = deps();
    expect(await main(['--fake', '--out', dir(), '--candidate', 'decide=fake-next'], run)).toBe(1);
    expect(run.said.join('')).toContain('No measurement of the pinned versions');
    expect(run.reached).not.toContain('ask');
  });

  it('refuses a candidate that is the pinned version, before anything is asked', async () => {
    const out = dir();
    const run = deps();
    await main(['--fake', '--out', out, '--runs', '1'], { ...run, ...on('2026-12-04') });
    run.reached.length = 0;
    expect(await main(['--fake', '--out', out, '--candidate', 'decide=fake'], { ...run, ...on('2026-12-05') })).toBe(1);
    expect(run.said.join('')).toContain('is the pinned version');
    expect(run.reached).not.toContain('ask');
  });

  it('asks the live models for the candidate with the person’s keys, and names the result by both versions', async () => {
    const out = dir();
    const live = { INTENT_ENGINE: 'live', TYPESAFE_API_KEY: 'ts-test', GRUNDEN_API_KEY: 'gr-test' };
    const run = deps({
      env: live,
      candidate: (keys, candidate) => {
        run.reached.push(`candidate ${keys.typesafeKey} ${candidate.decide ?? ''}`);
        return { ...createFakeIntentEngine(), versions: candidateVersions(PINNED, candidate) };
      },
    });
    expect(await main(['--no-langfuse', '--out', out, '--runs', '1'], { ...run, ...on('2026-12-04') })).toBe(2);
    await main(['--no-langfuse', '--out', out, '--runs', '1', '--candidate', 'decide=jev-1.15.0'], { ...run, ...on('2026-12-05') });

    expect(run.reached).toContain('candidate ts-test jev-1.15.0');
    const file = join(out, '2026-12-05-candidate-jev-1.15.0-deepseek-v4.1-flash-1017-vs-jev-1.14.0-deepseek-v4.1-flash-1017.json');
    const written = JSON.parse(readFileSync(file, 'utf8')) as { versions: unknown; candidate: { pinned: unknown } };
    expect(written.versions).toEqual({ decide: 'jev-1.15.0', read: PINNED.read });
    expect(written.candidate.pinned).toEqual(PINNED);
  });

  it('says how to measure a candidate in its help', async () => {
    const run = deps();
    expect(await main(['--help'], run)).toBe(0);
    const help = run.printed.join('');
    expect(help).toContain('--candidate decide=VERSION');
    expect(help).toContain('--candidate read=VERSION');
  });
});
