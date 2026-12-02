/**
 * The intent card and view link cut-offs, set from the measurement
 * (BCPLA-119, ADR-0011): the view link has a cut-off of its own, and the
 * measurement recommends both `appear` and the view link's cut-off, chosen on
 * tuning phrases and accepted on held-out phrases, over every language and
 * per language. Only a live measurement sets the values; these tests drive the
 * pure functions, a scripted measurement and the intent box's ask over the
 * deterministic fake.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Connection, openDatabase } from '@/db/client';
import { runMigrations } from '@/db/migrate';
import { tenantScope } from '@/db/repositories/scope';
import { seedDatabase } from '@/db/seed';
import { SCALES } from '@/db/seed/blueprint';
import { PINNED_TODAY } from '@/db/seed/options';
import type { PlainDate } from '@/domain/dates';
import {
  type CalibratedAsk,
  expectedViewLink,
  recommendCutOff,
  topViewLink,
  viewCalibratedAsk,
} from '@/domain/intent-calibration';
import type { Phrase, Scores } from '@/domain/intent-evals';
import {
  type DecisionAnswers,
  INTENT_QUESTION,
  INTENT_THRESHOLDS,
  NO_VIEW,
  ON_TOPIC_QUESTION,
  VIEW_QUESTION,
  intentsFor,
  pickView,
  rankViews,
} from '@/domain/intents';
import { createFakeIntentEngine } from '@/integrations';
import { measuredAsk } from '@/intent-measure/ask';
import { type AskResult, type MeasuredAsk, measurementSummary, runMeasurement } from '@/intent-measure/run';
import { PERMISSIONS, type Role } from '@/lib/session';

const mayOpen = (role: Role) => (permission: keyof typeof PERMISSIONS) =>
  (PERMISSIONS[permission] as readonly Role[]).includes(role);

function answers(intent: Record<string, number>, view: Record<string, number>, onTopic = 0.95): DecisionAnswers {
  return {
    [ON_TOPIC_QUESTION]: { type: 'yes_no', probability: onTopic },
    [INTENT_QUESTION]: { type: 'choice', probabilities: intent },
    [VIEW_QUESTION]: { type: 'choice', probabilities: view },
  };
}

const SOMETHING = { 'Something else': 0.8 };

const RIGHT_SCORES: Scores = {
  rightIntent: null,
  rightCardDecision: 1,
  wrongCard: 0,
  typedExpected: 0,
  typedRight: 0,
  typedReadRight: null,
  typedFilledWrong: 0,
};

const tuning = { source: 'written', split: 'tuning', mustPass: true, expect: null } as const;
const viewPhrase: Phrase = { lang: 'sv', kind: 'view', text: 'öppna betalningskörningen', view: 'payment-run', ...tuning };
const bookPhrase: Phrase = { lang: 'sv', kind: 'no-intent', text: 'boka anna på yoga', signpost: 'book-class', ...tuning };
const somethingPhrase: Phrase = { lang: 'en', kind: 'no-intent', text: 'what can this box do', ...tuning };
const fullPhrase: Phrase = { ...tuning, lang: 'sv', kind: 'full', text: 'frys anna linds medlemskap', expect: 'freeze-subscription' };

// ---------------------------------------------------------------------------
// The view link's own cut-off
// ---------------------------------------------------------------------------

describe('the view link cut-off', () => {
  it('is a constant of its own, left where appear is until a live measurement names another', () => {
    expect(INTENT_THRESHOLDS.appear).toBe(0.4);
    expect(INTENT_THRESHOLDS.viewLink).toBe(0.4);
  });

  it('offers the view at the cut-off and none just under it', () => {
    const at = rankViews(intentsFor('owner'), answers(SOMETHING, { Payments: INTENT_THRESHOLDS.viewLink }), mayOpen('owner'));
    expect(at?.id).toBe('payments');
    const under = rankViews(intentsFor('owner'), answers(SOMETHING, { Payments: INTENT_THRESHOLDS.viewLink - 0.01 }), mayOpen('owner'));
    expect(under).toBeNull();
  });
});

describe('the view a view link would open, whatever its cut-off', () => {
  it('is the view question’s top view with its probability, even under the cut-off', () => {
    const pick = pickView(intentsFor('owner'), answers(SOMETHING, { Payments: 0.25, Classes: 0.1 }), mayOpen('owner'));
    expect(pick?.view.id).toBe('payments');
    expect(pick?.probability).toBe(0.25);
  });

  it('is the list view, for a view that needs an id', () => {
    expect(pickView(intentsFor('owner'), answers(SOMETHING, { 'Payment run': 0.3 }), mayOpen('owner'))?.view.id).toBe('payments');
  });

  it('is a winning signpost’s own view at probability 1, which no cut-off holds back', () => {
    const pick = pickView(intentsFor('front_desk'), answers({ 'Book a class': 0.8 }, { [NO_VIEW]: 0.9 }), mayOpen('front_desk'));
    expect(pick?.view.id).toBe('classes');
    expect(pick?.probability).toBe(1);
  });

  it('is none when no cut-off would offer a link: off-topic, an intent card, No page first, or a view the role may not open', () => {
    expect(pickView(intentsFor('owner'), answers(SOMETHING, { Payments: 0.9 }, 0.1), mayOpen('owner'))).toBeNull();
    expect(pickView(intentsFor('owner'), answers({ 'Freeze a subscription': 0.8 }, { Members: 0.8 }), mayOpen('owner'))).toBeNull();
    expect(pickView(intentsFor('owner'), answers(SOMETHING, { Payments: 0.3, [NO_VIEW]: 0.3 }), mayOpen('owner'))).toBeNull();
    expect(pickView(intentsFor('front_desk'), answers(SOMETHING, { Payments: 0.8 }), mayOpen('front_desk'))).toBeNull();
  });

  it('is read by calibration as a view id and a probability, none as no view at probability 0', () => {
    expect(topViewLink(intentsFor('owner'), answers(SOMETHING, { Payments: 0.25 }), mayOpen('owner'))).toEqual({
      viewId: 'payments',
      probability: 0.25,
    });
    expect(topViewLink(intentsFor('owner'), answers(SOMETHING, { [NO_VIEW]: 0.9 }), mayOpen('owner'))).toEqual({
      viewId: null,
      probability: 0,
    });
  });
});

// ---------------------------------------------------------------------------
// Calibrating the view link
// ---------------------------------------------------------------------------

describe('the view a phrase’s view link should open', () => {
  it('is a view phrase’s list view, a no intent phrase’s signpost’s view, and none for Something else or another kind', () => {
    expect(expectedViewLink(viewPhrase)).toBe('payments');
    expect(expectedViewLink(bookPhrase)).toBe('classes');
    expect(expectedViewLink(somethingPhrase)).toBeNull();
    expect(expectedViewLink(fullPhrase)).toBeNull();
  });
});

describe('a view or no intent phrase’s ask as the view link cut-off reads it', () => {
  it('carries the view as the pick, the view to open as expected, and no must-pass check', () => {
    expect(viewCalibratedAsk(viewPhrase, { viewId: 'payments', probability: 0.6 }, RIGHT_SCORES)).toEqual({
      lang: 'sv',
      kind: 'view',
      text: viewPhrase.text,
      expect: 'payments',
      split: 'tuning',
      mustPass: null,
      pick: { intentId: 'payments', probability: 0.6 },
      typedRight: true,
      filledWrong: false,
    });
  });

  it('has no pick when the intent engine gave no answer', () => {
    expect(viewCalibratedAsk(bookPhrase, { viewId: 'classes', probability: 1 }, null)).toMatchObject({ pick: null });
  });

  it('is none for the phrase kinds the view link cut-off does not read', () => {
    expect(viewCalibratedAsk(fullPhrase, { viewId: null, probability: 0 }, RIGHT_SCORES)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// The recommendation
// ---------------------------------------------------------------------------

function ask(overrides: Partial<CalibratedAsk> & { readonly probability: number; readonly picked?: string }): CalibratedAsk {
  const { probability, picked = 'freeze-subscription', ...rest } = overrides;
  return {
    lang: 'sv',
    kind: 'full',
    text: `phrase ${Math.random()}`,
    expect: 'freeze-subscription',
    split: 'tuning',
    mustPass: null,
    pick: { intentId: picked, probability },
    typedRight: true,
    filledWrong: false,
    ...rest,
  };
}

describe('the recommended cut-off for a constant', () => {
  // sv alone would take 0.20; en's wrong card at 0.30 holds every language to 0.35.
  const asks = [
    ask({ lang: 'sv', probability: 0.3 }),
    ask({ lang: 'en', probability: 0.3, picked: 'find-member' }),
    ask({ lang: 'en', probability: 0.8 }),
  ];

  it('is chosen over every language’s tuning asks, with each language’s own choice beside it', () => {
    const appear = recommendCutOff('appear', asks);
    expect(appear.constant).toBe('appear');
    expect(appear.now).toBe(INTENT_THRESHOLDS.appear);
    expect(appear.overall.cutOff).toBe(0.35);
    expect(appear.byLanguage.map(({ lang, choice }) => [lang, choice.cutOff])).toEqual([
      ['sv', 0.2],
      ['en', 0.35],
    ]);
    expect(appear.riskCoverage[0]).toMatchObject({ cutOff: 0.2, asks: 3, cards: 3, wrong: 1 });
  });

  it('names no change until held-out asks accept the cut-off', () => {
    expect(recommendCutOff('appear', asks).change).toBeNull();
    const accepted = recommendCutOff('appear', [...asks, ask({ lang: 'en', split: 'held-out', probability: 0.9 })]);
    expect(accepted.overall.accepted).toBe(true);
    expect(accepted.change).toBe(0.35);
  });

  it('names no change when the measurement names the value the constant has now', () => {
    const same = recommendCutOff('viewLink', [
      ask({ kind: 'view', expect: 'payments', picked: 'payments', probability: 0.4 }),
      ask({ kind: 'view', expect: 'classes', picked: 'payments', probability: 0.35 }),
      ask({ kind: 'view', expect: 'payments', picked: 'payments', probability: 0.9, split: 'held-out' }),
    ]);
    expect(same.now).toBe(INTENT_THRESHOLDS.viewLink);
    expect(same.overall).toMatchObject({ cutOff: 0.4, accepted: true });
    expect(same.change).toBeNull();
  });
});

describe('the view link cut-off from unanswered asks', () => {
  const unanswered = (over: Partial<CalibratedAsk> = {}): CalibratedAsk => ({
    ...ask({ kind: 'view', expect: 'payments', probability: 0 }),
    pick: null,
    typedRight: false,
    ...over,
  });

  it('recommends no cut-off when the intent engine answered none of the view asks', () => {
    const none = recommendCutOff('viewLink', [unanswered(), unanswered(), unanswered({ split: 'held-out' })]);
    expect(none.overall.cutOff).toBeNull();
    expect(none.overall.accepted).toBe(false);
    expect(none.change).toBeNull();
  });

  it('does not count an unanswered view ask as one that showed no wrong link', () => {
    // One answered ask opens the wrong view at 0.30; sixty unanswered ones would dilute it under the bar at 0.20.
    const asks = [
      ask({ kind: 'view', expect: 'payments', picked: 'classes', probability: 0.3 }),
      ...Array.from({ length: 60 }, () => unanswered()),
    ];
    const choice = recommendCutOff('viewLink', asks).overall;
    expect(choice.cutOff).toBe(0.35);
    expect(choice.tuning).toMatchObject({ asks: 1 });
  });
});

// ---------------------------------------------------------------------------
// The measurement and its summary
// ---------------------------------------------------------------------------

const DAY = '2026-12-02' as PlainDate;
const VERSIONS = { decide: 'jev-1.14.0', read: 'deepseek-v4.1-flash-1017' };

const svFreeze: Phrase = { ...fullPhrase };
const svPayments: Phrase = { lang: 'sv', kind: 'view', text: 'öppna betalningar', view: 'payments', ...tuning };
const svClasses: Phrase = { lang: 'sv', kind: 'view', text: 'visa passen', view: 'classes', ...tuning };
const svHeldOut: Phrase = { lang: 'sv', kind: 'view', text: 'gå till betalningar', view: 'payments', ...tuning, split: 'held-out' };

/** An answer as the intent box gives it at 0.40, with the decision model's first intent and the view link's pick. */
function answer(intent: { readonly id: string | null; readonly p: number }, view: { readonly id: string | null; readonly p: number }): AskResult {
  const card = intent.id !== null && intent.p >= 0.4;
  return {
    ok: true,
    answer: {
      firstCard: card ? intent.id : null,
      typed: [],
      signpost: null,
      view: !card && view.id !== null && view.p >= 0.4 ? view.id : null,
    },
    cards: card && intent.id !== null ? [{ intentId: intent.id, probability: intent.p, fields: [] }] : [],
    calls: [],
    pick: { intentId: intent.id, probability: intent.p },
    viewPick: { viewId: view.id, probability: view.p },
  };
}

function scripted(picks: Readonly<Record<string, AskResult>>): MeasuredAsk {
  return (text) => Promise.resolve(picks[text] ?? { ok: false, message: 'not scripted', calls: [] });
}

describe('the cut-offs in a measurement', () => {
  const none = { id: null, p: 0 };
  const run = (phrases: readonly Phrase[]) =>
    runMeasurement({
      phrases,
      ask: scripted({
        [svFreeze.text]: answer({ id: 'freeze-subscription', p: 0.8 }, none),
        [svPayments.text]: answer(none, { id: 'payments', p: 0.6 }),
        [svClasses.text]: answer(none, { id: 'payments', p: 0.3 }),
        [svHeldOut.text]: answer(none, { id: 'payments', p: 0.7 }),
      }),
      log: null,
      versions: VERSIONS,
      day: DAY,
    });

  it('keeps each ask’s view link pick in the result file', async () => {
    const measurement = await run([svPayments]);
    expect(measurement.results[0]).toMatchObject({ viewPick: { viewId: 'payments', probability: 0.6 } });
  });

  it('recommends appear from every ask and the view link cut-off from the view and no intent asks', async () => {
    const measurement = await run([svFreeze, svPayments, svClasses, svHeldOut]);
    const [appear, viewLink] = measurement.cutOffs;
    expect(appear?.constant).toBe('appear');
    expect(appear?.riskCoverage[0]?.asks).toBe(3 * 3);
    expect(viewLink?.constant).toBe('viewLink');
    expect(viewLink?.riskCoverage[0]?.asks).toBe(2 * 3);
    expect(viewLink?.overall).toMatchObject({ cutOff: 0.35, accepted: true });
    expect(viewLink?.change).toBe(0.35);
  });

  it('prints the cut-offs to set, over every language and per language, and the constant to change', async () => {
    const summary = measurementSummary(await run([svFreeze, svPayments, svClasses, svHeldOut]), 'result.json');
    expect(summary).toContain('## The cut-offs to set');

    const appear = summary.slice(summary.indexOf('### `INTENT_THRESHOLDS.appear`'), summary.indexOf('### `INTENT_THRESHOLDS.viewLink`'));
    expect(appear).toContain('Now 0.40. Set `INTENT_THRESHOLDS.appear` to 0.20.');
    expect(appear).toContain('| Languages | Cut-off on tuning | Wrong on tuning | Held-out at the cut-off | Accepted |');
    expect(appear).toContain('| All languages | 0.20 | 0% | 0% wrong | yes |');
    expect(appear).toContain('| sv | 0.20 | 0% | 0% wrong | yes |');
    expect(appear).toContain('| Cut-off | Shown (coverage) | Wrong of those (risk) | Wrong (of all asks) | Must-pass phrases wrong |');

    const viewLink = summary.slice(summary.indexOf('### `INTENT_THRESHOLDS.viewLink`'));
    expect(viewLink).toContain('Now 0.40. Set `INTENT_THRESHOLDS.viewLink` to 0.35.');
    expect(viewLink).toContain('| All languages | 0.35 | 0% | 0% wrong | yes |');
    expect(viewLink).toContain('| Cut-off | Shown (coverage) | Wrong of those (risk) | Wrong (of all asks) |');
    expect(viewLink).toContain('| 0.20 | 100% | 50% | 50% |');
    expect(viewLink).toContain('| 0.35 | 50% | 0% | 0% |');
  });

  it('says why a constant stays as it is', async () => {
    const summary = measurementSummary(await run([svFreeze, svPayments, svClasses]), 'result.json');
    expect(summary).toContain('Now 0.40. Leave `INTENT_THRESHOLDS.viewLink` at 0.40: no held-out asks to accept 0.35 on.');
    expect(summary).toContain('| All languages | 0.35 | 0% | no held-out asks | no |');
  });
});

describe('the intent box’s own ask over the fake', () => {
  let dir: string;
  let connection: Connection;
  let measured: MeasuredAsk;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'beefcake-intent-cut-offs-'));
    const path = join(dir, 'intent-cut-offs.db');
    runMigrations(path);
    connection = openDatabase(path);
    seedDatabase(connection, { today: PINNED_TODAY, seed: 'intent-cut-offs-test', scale: SCALES.tiny });
    const puls = (connection.sqlite.prepare('select id from tenants where name = ?').get('Puls Träning') as { id: string }).id;
    measured = measuredAsk({ scope: tenantScope(puls, { db: connection.db }), engine: createFakeIntentEngine(), today: PINNED_TODAY });
  });

  afterAll(() => {
    connection.sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('carries the view link pick, which agrees with the link the ask offers', async () => {
    for (const text of ['open payments', 'go to the class schedule', 'book anna on yoga', 'freeze anna lind for two months']) {
      const result = await measured(text);
      if (!result.ok) throw new Error(`${text}: ${result.message}`);
      expect(result.viewPick, text).toBeDefined();
      const offered = result.answer.view ?? null;
      if (offered !== null) {
        expect(result.viewPick?.viewId, text).toBe(offered);
        expect(result.viewPick?.probability ?? 0, text).toBeGreaterThanOrEqual(INTENT_THRESHOLDS.viewLink);
      } else if ((result.viewPick?.viewId ?? null) !== null) {
        expect(result.viewPick?.probability, text).toBeLessThan(INTENT_THRESHOLDS.viewLink);
      }
    }
  });
});
