/**
 * The weekly measurement's alert (BCPLA-115): when a measurement on `develop`
 * opens or updates the one issue labelled `intent-measurement`, and what it says.
 * GitHub is an in-memory tracker here; nothing is sent.
 */

import { describe, expect, it } from 'vitest';
import type { PlainDate } from '@/domain/dates';
import type { MustPassFailure, PhraseRef } from '@/domain/intent-evals';
import { type AlertMeasurement, MEASUREMENT_ALERT_LABEL, measurementAlert } from '@/intent-measure/alert';
import { type AlertDeps, type IssueTracker, main } from '@/intent-measure/alert-cli';

const VERSIONS = { decide: 'jev-1.14.0', read: 'deepseek-v4.1-flash-1017' };
const CONTEXT = { resultFile: '2026-12-07-jev-1.14.0-deepseek-v4.1-flash-1017-weekly.json', runUrl: 'https://github.com/o/r/actions/runs/42' };

const pizza: MustPassFailure = { lang: 'en', kind: 'off-topic', text: 'order pizza for the office', check: 'no-card', wrongRuns: [1, 3] };
const svRegister: PhraseRef = { lang: 'sv', kind: 'full', text: 'ny medlem Sara Ek 0701234567', right: 1, runs: 3 };
const svFreeze: PhraseRef = { lang: 'sv', kind: 'unusual', text: 'pausa annas kort', right: 0, runs: 3 };
const fiFreeze: PhraseRef = { lang: 'fi', kind: 'full', text: 'jäädytä annan jäsenyys', right: 2, runs: 3 };
const unstableNo: PhraseRef = { lang: 'no', kind: 'full', text: 'frys anna', right: 2, runs: 3 };

function measurement(over: Partial<AlertMeasurement> = {}): AlertMeasurement {
  return {
    day: '2026-12-07' as PlainDate,
    versions: VERSIONS,
    mustPass: { phrases: 40, failures: [] },
    comparison: { previous: '2026-11-30-jev-1.14.0-deepseek-v4.1-flash-1017-weekly.json', regressions: [], unstable: [], added: [] },
    ...over,
  };
}

const withDrops = (regressions: readonly PhraseRef[]): Partial<AlertMeasurement> => ({
  comparison: { ...measurement().comparison, regressions },
});

describe('the weekly measurement alert', () => {
  it('is not raised when every must-pass phrase is right and no language dropped', () => {
    expect(measurementAlert(measurement(), CONTEXT)).toEqual({ raise: false });
  });

  it('is not raised for phrases that are only newly unstable or added', () => {
    const quiet = measurement({ comparison: { ...measurement().comparison, unstable: [unstableNo], added: [fiFreeze] } });
    expect(measurementAlert(quiet, CONTEXT)).toEqual({ raise: false });
  });

  it('is not raised on a first measurement with nothing to compare with', () => {
    const first = measurement({ comparison: { previous: null, regressions: [], unstable: [unstableNo], added: [] } });
    expect(measurementAlert(first, CONTEXT)).toEqual({ raise: false });
  });

  it('is raised when a must-pass phrase is wrong, naming the phrase and its runs', () => {
    const alert = measurementAlert(measurement({ mustPass: { phrases: 40, failures: [pizza] } }), CONTEXT);
    if (!alert.raise) throw new Error('expected an alert');
    expect(alert.title).toBe('Intent measurement 2026-12-07: 1 must-pass phrase wrong');
    expect(alert.body).toContain('en, off-topic: `order pizza for the office` must open no intent card; wrong in runs 1, 3.');
    expect(alert.drops).toEqual([]);
  });

  it('is raised when a language drops against the last committed result, grouping the phrases by language', () => {
    const alert = measurementAlert(measurement(withDrops([svRegister, fiFreeze, svFreeze])), CONTEXT);
    if (!alert.raise) throw new Error('expected an alert');
    expect(alert.title).toBe('Intent measurement 2026-12-07: dropped in sv, fi');
    expect(alert.drops).toEqual([
      { lang: 'sv', phrases: [svRegister, svFreeze] },
      { lang: 'fi', phrases: [fiFreeze] },
    ]);
    expect(alert.body).toContain('full: `ny medlem Sara Ek 0701234567`, right in 1 of 3 runs.');
    expect(alert.body).toContain('unusual: `pausa annas kort`, right in 0 of 3 runs.');
  });

  it('names both causes in the title when a must-pass phrase is wrong and a language dropped', () => {
    const both = measurement({ mustPass: { phrases: 40, failures: [pizza, { ...pizza, text: 'what is the weather' }] }, ...withDrops([svRegister]) });
    const alert = measurementAlert(both, CONTEXT);
    if (!alert.raise) throw new Error('expected an alert');
    expect(alert.title).toBe('Intent measurement 2026-12-07: 2 must-pass phrases wrong; dropped in sv');
  });

  it('says what was compared, which models, where the run is and what to do next', () => {
    const alert = measurementAlert(measurement(withDrops([svRegister])), CONTEXT);
    if (!alert.raise) throw new Error('expected an alert');
    expect(alert.body).toContain('`2026-11-30-jev-1.14.0-deepseek-v4.1-flash-1017-weekly.json`');
    expect(alert.body).toContain('`jev-1.14.0`');
    expect(alert.body).toContain('`deepseek-v4.1-flash-1017`');
    expect(alert.body).toContain('https://github.com/o/r/actions/runs/42');
    expect(alert.body).toContain('2026-12-07-jev-1.14.0-deepseek-v4.1-flash-1017-weekly.json');
    expect(alert.body).toContain('docs/runbooks/intent-measurement-alert.md');
  });
});

// ---------------------------------------------------------------------------
// The workflow's script, against an in-memory GitHub
// ---------------------------------------------------------------------------

interface StoredIssue {
  number: number;
  title: string;
  body: string;
  labels: readonly string[];
  comments: string[];
}

function memoryTracker(): { tracker: IssueTracker; issues: StoredIssue[]; calls: string[] } {
  const issues: StoredIssue[] = [];
  const calls: string[] = [];
  const find = (number: number): StoredIssue => {
    const issue = issues.find((each) => each.number === number);
    if (issue === undefined) throw new Error(`no issue ${number}`);
    return issue;
  };
  return {
    issues,
    calls,
    tracker: {
      openIssues: async (label) => {
        calls.push(`list ${label}`);
        return issues.filter((issue) => issue.labels.includes(label)).map(({ number, title }) => ({ number, title }));
      },
      create: async ({ title, body, labels }) => {
        calls.push('create');
        const issue = { number: 100 + issues.length, title, body, labels, comments: [] };
        issues.push(issue);
        return { number: issue.number, title };
      },
      update: async (number, { title, body }) => {
        calls.push(`update ${number}`);
        Object.assign(find(number), { title, body });
      },
      comment: async (number, body) => {
        calls.push(`comment ${number}`);
        find(number).comments.push(body);
      },
    },
  };
}

function deps(files: Record<string, unknown>, tracker: IssueTracker | { error: string }) {
  const out: string[] = [];
  const err: string[] = [];
  const value: AlertDeps = {
    readFile: (path) => {
      const file = files[path];
      if (file === undefined) throw new Error(`ENOENT: ${path}`);
      return JSON.stringify(file);
    },
    stdout: (text) => void out.push(text),
    stderr: (text) => void err.push(text),
    tracker: () => tracker,
  };
  return { deps: value, out, err };
}

const thisWeek = { ...measurement(withDrops([svRegister])), results: [] };
const nextWeek = { ...measurement({ day: '2026-12-14' as PlainDate, mustPass: { phrases: 40, failures: [pizza] } }), results: [] };

describe('the alert script of the weekly workflow', () => {
  it('opens one issue labelled intent-measurement for a live result that drops', async () => {
    const memory = memoryTracker();
    const { deps: d } = deps({ 'week1.json': thisWeek }, memory.tracker);
    expect(await main(['--result', 'week1.json', '--live', '--run-url', 'https://github.com/o/r/actions/runs/1'], d)).toBe(0);
    expect(memory.issues).toHaveLength(1);
    expect(memory.issues[0]?.labels).toEqual([MEASUREMENT_ALERT_LABEL]);
    expect(memory.issues[0]?.title).toBe('Intent measurement 2026-12-07: dropped in sv');
    expect(memory.issues[0]?.body).toContain('https://github.com/o/r/actions/runs/1');
  });

  it('updates the open issue on a second run rather than opening another', async () => {
    const memory = memoryTracker();
    const files = { 'week1.json': thisWeek, 'week2.json': nextWeek };
    await main(['--result', 'week1.json', '--live'], deps(files, memory.tracker).deps);
    expect(await main(['--result', 'week2.json', '--live'], deps(files, memory.tracker).deps)).toBe(0);
    expect(memory.issues).toHaveLength(1);
    expect(memory.issues[0]?.title).toBe('Intent measurement 2026-12-14: 1 must-pass phrase wrong');
    expect(memory.issues[0]?.body).toContain('`order pizza for the office`');
    expect(memory.issues[0]?.comments).toHaveLength(1);
    expect(memory.issues[0]?.comments[0]).toContain('Intent measurement 2026-12-14: 1 must-pass phrase wrong');
  });

  it('touches no issue when nothing is wrong', async () => {
    const memory = memoryTracker();
    const { deps: d, out } = deps({ 'fine.json': { ...measurement(), results: [] } }, memory.tracker);
    expect(await main(['--result', 'fine.json', '--live'], d)).toBe(0);
    expect(memory.calls).toEqual([]);
    expect(out.join('')).toContain('No must-pass phrase wrong and no language dropped');
  });

  it('only says what it would raise for a measurement of the fake', async () => {
    const memory = memoryTracker();
    const { deps: d, out } = deps({ 'fake.json': thisWeek }, memory.tracker);
    expect(await main(['--result', 'fake.json'], d)).toBe(0);
    expect(memory.calls).toEqual([]);
    expect(out.join('')).toContain('Measured against the fake: no issue opened or updated.');
    expect(out.join('')).toContain('Intent measurement 2026-12-07: dropped in sv');
  });

  it('fails when GitHub cannot be reached for a live alert', async () => {
    const { deps: d, err } = deps({ 'week1.json': thisWeek }, { error: 'GITHUB_TOKEN is not set.' });
    expect(await main(['--result', 'week1.json', '--live'], d)).toBe(1);
    expect(err.join('')).toContain('GITHUB_TOKEN is not set.');
  });

  it('fails without a result file to read', async () => {
    const memory = memoryTracker();
    expect(await main(['--live'], deps({}, memory.tracker).deps)).toBe(1);
    expect(await main(['--result', 'missing.json', '--live'], deps({}, memory.tracker).deps)).toBe(1);
    expect(memory.calls).toEqual([]);
  });
});
