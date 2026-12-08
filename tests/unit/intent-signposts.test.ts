/**
 * Signposts and Something else in the intent catalogue (BCPLA-109, ADR-0011).
 * The decision model chooses among the intents, the signposts and Something
 * else; when a signpost or Something else ranks first no intent card opens.
 * Driven by the pure functions, by the ask with the scriptable fake engine
 * against a seeded database, and by the measurement's scoring.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type AskInput, askIntents } from '@/app/(tenant)/app/_intent/ask';
import { type Connection, openDatabase } from '@/db/client';
import { runMigrations } from '@/db/migrate';
import { tenantScope } from '@/db/repositories/scope';
import { seedDatabase } from '@/db/seed';
import { SCALES } from '@/db/seed/blueprint';
import { PINNED_TODAY } from '@/db/seed/options';
import {
  CATALOGUE_INTENTS,
  INTENT_CATALOGUE,
  SIGNPOSTS,
  SOMETHING_ELSE,
  VIEW_MAP,
  catalogueGaps,
  signpostById,
  viewById,
} from '@/domain/intent-catalogue';
import {
  type Answer,
  type Phrase,
  type ScoredAsk,
  answerOf,
  scoreAnswer,
  signpostsByLanguage,
} from '@/domain/intent-evals';
import {
  type DecisionAnswers,
  type DecisionQuestions,
  INTENTS,
  INTENT_QUESTION,
  INTENT_THRESHOLDS,
  ON_TOPIC_QUESTION,
  buildQuestions,
  chosenSignpost,
  rankIntents,
} from '@/domain/intents';
import { type FakeIntentEngine, type FakeIntentScript, createFakeIntentEngine, createIntegrations } from '@/integrations';
import { measuredAsk } from '@/intent-measure/ask';
import { parseArgs } from '@/intent-measure/cli';
import { measurementSummary, runMeasurement } from '@/intent-measure/run';

// ---------------------------------------------------------------------------
// The catalogue
// ---------------------------------------------------------------------------

describe('the signposts in the intent catalogue', () => {
  it('are give notice, book a class and who has not paid, each pointing to its list view', () => {
    expect(SIGNPOSTS.map((signpost) => [signpost.id, signpost.name, signpost.view])).toEqual([
      ['give-notice', 'Give notice on a subscription', 'members'],
      ['book-class', 'Book a class', 'classes'],
      ['who-has-not-paid', 'Who has not paid', 'overview'],
    ]);
  });

  it('have a description and no body: no fields, no roles, no kind', () => {
    for (const signpost of SIGNPOSTS) {
      expect(signpost.description.length, signpost.id).toBeGreaterThan(0);
      expect(signpost).not.toHaveProperty('fields');
      expect(signpost).not.toHaveProperty('roles');
      expect(signpost).not.toHaveProperty('kind');
    }
  });

  it('are found by their id, and nothing is found for Something else or an intent', () => {
    expect(signpostById('book-class')?.view).toBe('classes');
    expect(signpostById(SOMETHING_ELSE.id)).toBeUndefined();
    expect(signpostById('freeze-subscription')).toBeUndefined();
  });

  it('point only to views that need no id, so a view link can open them', () => {
    for (const signpost of SIGNPOSTS) expect(viewById(signpost.view)?.path, signpost.id).not.toContain('[');
  });
});

describe('Something else', () => {
  it('is described as any task on the tenant surface that none of the other entries is', () => {
    expect(SOMETHING_ELSE).toMatchObject({ id: 'something-else', name: 'Something else' });
    expect(SOMETHING_ELSE.description).toMatch(/none of the other/i);
    expect(SOMETHING_ELSE).not.toHaveProperty('view');
  });

  it('is the last entry of the catalogue, after the intents and the signposts', () => {
    expect(INTENT_CATALOGUE.map((entry) => entry.id)).toEqual([
      ...CATALOGUE_INTENTS.map((intent) => intent.id),
      'give-notice',
      'book-class',
      'who-has-not-paid',
      'something-else',
    ]);
  });
});

describe('the catalogue coverage check, for signposts', () => {
  it('finds every signpost pointing to a list view in the view map', () => {
    expect(catalogueGaps(VIEW_MAP.map((view) => view.path)).signpostsWithoutListView).toEqual([]);
  });

  it('fails on a signpost whose view is not in the view map', () => {
    const [first] = SIGNPOSTS;
    const gaps = catalogueGaps(VIEW_MAP.map((view) => view.path), VIEW_MAP, CATALOGUE_INTENTS, [
      { ...first, view: 'bookings' },
    ]);
    expect(gaps.signpostsWithoutListView).toEqual(['give-notice']);
  });

  it('fails on a signpost pointing to a view that needs an id, such as one member', () => {
    const [first] = SIGNPOSTS;
    const gaps = catalogueGaps(VIEW_MAP.map((view) => view.path), VIEW_MAP, CATALOGUE_INTENTS, [
      { ...first, view: 'member' },
    ]);
    expect(gaps.signpostsWithoutListView).toEqual(['give-notice']);
  });
});

// ---------------------------------------------------------------------------
// The intent question and the ranking
// ---------------------------------------------------------------------------

describe('the intent question', () => {
  it('offers the intents, the signposts and Something else last, by name and description', () => {
    const question = buildQuestions(INTENTS, [], INTENT_CATALOGUE)[INTENT_QUESTION];
    expect(question?.type).toBe('choice');
    const options = question?.type === 'choice' ? question.options : {};
    expect(Object.keys(options)).toEqual(INTENT_CATALOGUE.map((entry) => entry.name));
    expect(Object.keys(options).at(-1)).toBe('Something else');
    expect(options['Book a class']).toBe(signpostById('book-class')?.description);
  });

  it('asks no field question for a signpost or for Something else', () => {
    const questions = buildQuestions(INTENTS, [], INTENT_CATALOGUE);
    const names = Object.keys(questions);
    for (const entry of [...SIGNPOSTS, SOMETHING_ELSE]) {
      expect(names.some((name) => name.startsWith(`${entry.id}.`)), entry.id).toBe(false);
    }
  });
});

function answers(probabilities: Record<string, number>, onTopic = 0.95): DecisionAnswers {
  return {
    [ON_TOPIC_QUESTION]: { type: 'yes_no', probability: onTopic },
    [INTENT_QUESTION]: { type: 'choice', probabilities },
  };
}

describe('ranking the intent cards against the signposts and Something else', () => {
  it('opens no intent card when a signpost ranks first', () => {
    expect(rankIntents(INTENTS, answers({ 'Book a class': 0.55, 'Find a member': 0.45 }))).toEqual([]);
  });

  it('opens no intent card when Something else ranks first', () => {
    expect(rankIntents(INTENTS, answers({ 'Something else': 0.5, 'Freeze a subscription': 0.45 }))).toEqual([]);
  });

  it('opens no intent below a winning signpost, even one above the appear threshold', () => {
    const below = answers({ 'Give notice on a subscription': 0.5, "Show a member's subscription": INTENT_THRESHOLDS.appear + 0.05 });
    expect(rankIntents(INTENTS, below)).toEqual([]);
  });

  it('opens no intent below a winning signpost even when its card is already shown', () => {
    const below = answers({ 'Give notice on a subscription': 0.55, "Show a member's subscription": 0.45 });
    expect(rankIntents(INTENTS, below, ['show-subscription'])).toEqual([]);
  });

  it('opens an intent ranked first above a signpost as before', () => {
    const ranked = rankIntents(INTENTS, answers({ 'Freeze a subscription': 0.8, 'Give notice on a subscription': 0.15 }));
    expect(ranked.map(({ intent, probability }) => [intent.id, probability])).toEqual([['freeze-subscription', 0.8]]);
  });

  it('names the signpost or Something else that ranks first after an on-topic yes', () => {
    expect(chosenSignpost(answers({ 'Book a class': 0.7, 'Find a member': 0.25 }))).toBe('book-class');
    expect(chosenSignpost(answers({ 'Something else': 0.6, 'Find a member': 0.3 }))).toBe('something-else');
  });

  it('names none when an intent ranks first, or the text is off-topic', () => {
    expect(chosenSignpost(answers({ 'Freeze a subscription': 0.8, 'Book a class': 0.15 }))).toBeNull();
    expect(chosenSignpost(answers({ 'Book a class': 0.9 }, 0.1))).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// The ask, with the scriptable fake against a seeded database
// ---------------------------------------------------------------------------

describe('an ask the intent engine takes for a signpost or Something else', () => {
  let dir: string;
  let connection: Connection;
  let puls: string;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'beefcake-intent-signposts-'));
    const path = join(dir, 'intent-signposts.db');
    runMigrations(path);
    connection = openDatabase(path);
    seedDatabase(connection, { today: PINNED_TODAY, seed: 'intent-signposts-test', scale: SCALES.tiny });
    puls = (connection.sqlite.prepare('select id from tenants where name = ?').get('Puls Träning') as { id: string }).id;
  });

  afterAll(() => {
    connection.sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  });

  /** The scenarios' Given: "the intent engine takes <text> for <entry>". */
  function takes(text: string, probabilities: Record<string, number>): FakeIntentScript {
    return { answers: [{ text, decide: { [ON_TOPIC_QUESTION]: 0.95, [INTENT_QUESTION]: probabilities } }] };
  }

  async function ask(text: string, script: FakeIntentScript, input: Partial<AskInput> = {}) {
    const integrations = createIntegrations({ intentScript: script });
    const outcome = await askIntents(
      tenantScope(puls, { db: connection.db }),
      { text, role: 'front_desk', today: PINNED_TODAY, ...input },
      integrations,
    );
    if ('aborted' in outcome || !outcome.available) throw new Error('no answer');
    return { outcome, engine: integrations.intent as FakeIntentEngine };
  }

  /** The option names of the intent question in the ask's first decide call. */
  function intentOptions(engine: FakeIntentEngine): string[] {
    const intent = (engine.calls[0]?.asked as DecisionQuestions | undefined)?.[INTENT_QUESTION];
    return intent?.type === 'choice' ? Object.keys(intent.options) : [];
  }

  it('opens no intent card for a text taken for the signpost Book a class, and says which signpost won', async () => {
    const text = 'book erik on spinning tomorrow';
    const { outcome } = await ask(text, takes(text, { 'Book a class': 0.8 }));
    expect(outcome.cards).toEqual([]);
    expect(outcome.signpost).toBe('book-class');
  });

  it('opens no intent card for a text taken for Something else', async () => {
    const text = 'flytta alla pass till nästa vecka';
    const { outcome } = await ask(text, takes(text, { 'Something else': 0.8 }));
    expect(outcome.cards).toEqual([]);
    expect(outcome.signpost).toBe('something-else');
  });

  it('opens the intent card as before when an intent ranks first above a signpost', async () => {
    const text = 'find sara';
    const { outcome } = await ask(text, takes(text, { 'Find a member': 0.8, 'Give notice on a subscription': 0.1 }));
    expect(outcome.cards.map((card) => card.intentId)).toEqual(['find-member']);
    expect(outcome.signpost).toBeUndefined();
  });

  it('asks the decision model to choose among the whole catalogue, Something else last', async () => {
    const text = 'vilka har inte betalat';
    const { engine } = await ask(text, takes(text, { 'Who has not paid': 0.8 }));
    expect(intentOptions(engine)).toEqual(INTENT_CATALOGUE.map((entry) => entry.name));
  });

  it('chooses without Something else when the measurement leaves it out', async () => {
    const text = 'vilka har inte betalat';
    const catalogue = INTENT_CATALOGUE.filter((entry) => entry.id !== SOMETHING_ELSE.id);
    const { engine } = await ask(text, takes(text, { 'Who has not paid': 0.8 }), { catalogue });
    expect(intentOptions(engine)).not.toContain('Something else');
  });

  it('gives the measurement the signpost that won', async () => {
    const text = 'boka erik på spinning imorgon';
    const measured = measuredAsk({
      scope: tenantScope(puls, { db: connection.db }),
      engine: createFakeIntentEngine({ script: takes(text, { 'Book a class': 0.8 }) }),
      today: PINNED_TODAY,
    });
    expect(await measured(text)).toMatchObject({ ok: true, answer: { firstCard: null, signpost: 'book-class' } });
  });
});

// ---------------------------------------------------------------------------
// Scoring signpost phrases in the measurement
// ---------------------------------------------------------------------------

const giveNotice: Phrase = {
  lang: 'sv',
  kind: 'no-intent',
  text: 'säg upp annas medlemskap hon flyttar',
  expect: null,
  signpost: 'give-notice',
  mustPass: true,
  source: 'written',
  split: 'tuning',
};
const somethingElse: Phrase = { ...giveNotice, text: 'flytta alla pass till nästa vecka', signpost: undefined };
const freeze: Phrase = {
  lang: 'sv',
  kind: 'full',
  text: 'frys sara lind 2 månader skada',
  expect: 'freeze-subscription',
  mustPass: false,
  source: 'written',
  split: 'tuning',
};

const answered = (signpost: string | null, firstCard: string | null = null): Answer => ({ firstCard, typed: [], signpost });

describe('scoring a no intent phrase on its signpost', () => {
  it('counts the expected signpost ranked first as the right signpost', () => {
    expect(scoreAnswer(giveNotice, answered('give-notice'))).toMatchObject({ rightCardDecision: 1, rightSignpost: 1 });
  });

  it('counts another signpost, Something else or nothing as the wrong signpost, but still as no card', () => {
    for (const got of ['book-class', 'something-else', null]) {
      expect(scoreAnswer(giveNotice, answered(got)), String(got)).toMatchObject({ rightCardDecision: 1, rightSignpost: 0 });
    }
  });

  it('expects Something else for a no intent phrase that names no signpost', () => {
    expect(scoreAnswer(somethingElse, answered('something-else')).rightSignpost).toBe(1);
    expect(scoreAnswer(somethingElse, answered('give-notice')).rightSignpost).toBe(0);
  });

  it('gives no signpost score to a phrase of another kind', () => {
    expect(scoreAnswer(freeze, answered(null, 'freeze-subscription'))).not.toHaveProperty('rightSignpost');
  });

  it('reads the signpost beside the intent cards of an ask', () => {
    expect(answerOf([], 'book-class')).toEqual({ firstCard: null, typed: [], signpost: 'book-class', view: null });
    expect(answerOf([])).toEqual({ firstCard: null, typed: [], signpost: null, view: null });
  });

  it('counts per language how many no intent asks chose the expected signpost or Something else', () => {
    const asks: ScoredAsk[] = [
      { lang: 'sv', kind: 'no-intent', scores: scoreAnswer(giveNotice, answered('give-notice')) },
      { lang: 'sv', kind: 'no-intent', scores: scoreAnswer(giveNotice, answered('something-else')) },
      { lang: 'sv', kind: 'no-intent', scores: null },
      { lang: 'sv', kind: 'full', scores: scoreAnswer(freeze, answered(null, 'freeze-subscription')) },
      { lang: 'en', kind: 'no-intent', scores: scoreAnswer(somethingElse, answered('something-else')) },
    ];
    expect(signpostsByLanguage(asks)).toEqual([
      { lang: 'sv', asks: 3, right: 1 },
      { lang: 'en', asks: 1, right: 1 },
    ]);
  });
});

describe('a measurement of signpost phrases', () => {
  const VERSIONS = { decide: 'fake', read: 'fake' };
  const DAY = '2026-12-01' as const;

  it('passes a no intent must-pass phrase that opens no card, and reports a wrong signpost in the summary', async () => {
    const measurement = await runMeasurement({
      phrases: [giveNotice],
      runs: 1,
      ask: () => Promise.resolve({ ok: true, answer: answered('book-class'), cards: [], calls: [] }),
      log: null,
      versions: VERSIONS,
      day: DAY,
    });
    expect(measurement.mustPass.failures).toEqual([]);
    expect(measurement.signposts).toEqual([{ lang: 'sv', asks: 1, right: 0 }]);
    const summary = measurementSummary(measurement, 'result.json');
    expect(summary).toContain('## Signposts and Something else');
    expect(summary).toContain('- sv: 0 of 1');
    expect(summary).toContain('expected signpost `give-notice`, got `book-class`');
  });

  it('can be run without Something else, labelled so', () => {
    expect(parseArgs(['--without-something-else'])).toMatchObject({
      withoutSomethingElse: true,
      label: 'without Something else',
    });
    expect(parseArgs(['--without-something-else', '--label', 'signposts'])).toMatchObject({
      withoutSomethingElse: true,
      label: 'signposts',
    });
    expect(parseArgs([])).toMatchObject({ withoutSomethingElse: false });
  });
});
