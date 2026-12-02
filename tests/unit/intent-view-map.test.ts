/**
 * The view map in the intent box (BCPLA-112, ADR-0011): when no intent card
 * opens after an on-topic yes, the view question's top view, or a winning
 * signpost's view, gives one view link, "Open " plus the view's name, if the
 * staff user's role may open it. Driven by the pure functions, by the ask with
 * the scriptable fake engine against a seeded database, by the usage route's
 * seam for Wrong? on a view link, and by the measurement's scoring.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type AskInput, askIntents } from '@/app/(tenant)/app/_intent/ask';
import { sendScore } from '@/app/(tenant)/app/_intent/log';
import { recordUsage } from '@/app/(tenant)/app/_intent/usage';
import { createUsageTracker } from '@/app/(tenant)/app/_intent/usage-tracker';
import { ViewLinkView, viewLinkLabel } from '@/app/(tenant)/app/_intent/view-link';
import { type Connection, openDatabase } from '@/db/client';
import { runMigrations } from '@/db/migrate';
import * as observabilityRepo from '@/db/repositories/observability';
import { type TenantScope, tenantScope } from '@/db/repositories/scope';
import * as tenantsRepo from '@/db/repositories/tenants';
import { seedDatabase } from '@/db/seed';
import { SCALES } from '@/db/seed/blueprint';
import { PINNED_TODAY } from '@/db/seed/options';
import { INTENT_CATALOGUE, VIEW_MAP, viewById } from '@/domain/intent-catalogue';
import {
  type Answer,
  type Phrase,
  type ScoredAsk,
  answerOf,
  expectedView,
  scoreAnswer,
  viewLinksByLanguage,
} from '@/domain/intent-evals';
import {
  type DecisionAnswers,
  type DecisionQuestions,
  INTENTS,
  INTENT_QUESTION,
  INTENT_THRESHOLDS,
  NO_VIEW,
  ON_TOPIC_QUESTION,
  VIEW_QUESTION,
  buildChooseQuestions,
  intentsFor,
  rankViews,
  viewLink,
} from '@/domain/intents';
import { type FakeIntentEngine, type FakeIntentScript, createFakeIntentEngine, createFakeTraceLog, createIntegrations } from '@/integrations';
import { measuredAsk } from '@/intent-measure/ask';
import { measurementSummary, runMeasurement } from '@/intent-measure/run';
import { PERMISSIONS, type Role } from '@/lib/session';

const TRACE_ID = '0b5c8f9e-3a1d-4c2b-9e7f-6d5a4b3c2d1e';
const AT = '2026-08-26T08:00:00.000Z';

/** May this role open a page that checks this permission, as the nav decides. */
const mayOpen = (role: Role) => (permission: keyof typeof PERMISSIONS) =>
  (PERMISSIONS[permission] as readonly Role[]).includes(role);

// ---------------------------------------------------------------------------
// The view question
// ---------------------------------------------------------------------------

describe('the view question in step 1', () => {
  const questions = buildChooseQuestions(INTENT_CATALOGUE, VIEW_MAP);

  it('offers the eleven views by name and description, and No page last', () => {
    const view = questions[VIEW_QUESTION];
    expect(view?.type).toBe('choice');
    if (view?.type !== 'choice') return;
    expect(Object.keys(view.options)).toEqual([...VIEW_MAP.map((entry) => entry.name), NO_VIEW]);
    for (const entry of VIEW_MAP) expect(view.options[entry.name], entry.id).toBe(entry.description);
    expect(view.options[NO_VIEW]?.length).toBeGreaterThan(0);
  });

  it('is a question of its own: no view is mixed into the intent catalogue question', () => {
    const intent = questions[INTENT_QUESTION];
    if (intent?.type !== 'choice') throw new Error('no intent question');
    expect(Object.keys(intent.options)).toEqual(INTENT_CATALOGUE.map((entry) => entry.name));
  });

  it('is asked only when views are given, so the questions of a whole pause read as before', () => {
    expect(buildChooseQuestions(INTENT_CATALOGUE)).not.toHaveProperty(VIEW_QUESTION);
  });
});

describe('the view descriptions', () => {
  it('each say the page and the words staff may write for it (ADR-0011 template)', () => {
    for (const view of VIEW_MAP) {
      expect(view.description, view.id).toContain('Staff may write: ');
      const sentences = view.description.split(/(?<=[.?!])\s+/).filter((sentence) => sentence.trim() !== '');
      expect(sentences.length, view.id).toBeGreaterThanOrEqual(2);
      expect(sentences.length, view.id).toBeLessThanOrEqual(5);
    }
  });
});

// ---------------------------------------------------------------------------
// Ranking the views
// ---------------------------------------------------------------------------

function answers(intent: Record<string, number>, view: Record<string, number>, onTopic = 0.95): DecisionAnswers {
  return {
    [ON_TOPIC_QUESTION]: { type: 'yes_no', probability: onTopic },
    [INTENT_QUESTION]: { type: 'choice', probabilities: intent },
    [VIEW_QUESTION]: { type: 'choice', probabilities: view },
  };
}

const SOMETHING = { 'Something else': 0.8 };

describe('rankViews', () => {
  it('gives the view ranked first when no intent card opens', () => {
    const view = rankViews(intentsFor('owner'), answers(SOMETHING, { Payments: 0.8 }), mayOpen('owner'));
    expect(view?.id).toBe('payments');
  });

  it('gives none to a role without the view’s permission', () => {
    expect(rankViews(intentsFor('front_desk'), answers(SOMETHING, { Payments: 0.8 }), mayOpen('front_desk'))).toBeNull();
  });

  it('links a winning signpost to its own view, whatever the view question says', () => {
    const view = rankViews(intentsFor('front_desk'), answers({ 'Book a class': 0.8 }, { [NO_VIEW]: 0.9 }), mayOpen('front_desk'));
    expect(view?.id).toBe('classes');
  });

  it('gives none when Something else wins and the view question says No page', () => {
    expect(rankViews(intentsFor('owner'), answers(SOMETHING, { [NO_VIEW]: 0.8 }), mayOpen('owner'))).toBeNull();
  });

  it('gives none when an intent card is shown', () => {
    const view = rankViews(intentsFor('front_desk'), answers({ 'Freeze a subscription': 0.8 }, { Members: 0.8 }), mayOpen('front_desk'));
    expect(view).toBeNull();
  });

  it('gives none while an intent card already shown stays', () => {
    const stays = answers({ 'Freeze a subscription': INTENT_THRESHOLDS.stay + 0.05, 'Something else': 0.2 }, { Members: 0.8 });
    expect(rankViews(intentsFor('front_desk'), stays, mayOpen('front_desk'), ['freeze-subscription'])).toBeNull();
  });

  it('gives none for an ask the role is not allowed to do, even for a view it may open', () => {
    for (const view of ['Settings', 'Overview']) {
      const ranked = rankViews(intentsFor('front_desk'), answers({ 'Change a setting': 0.8 }, { [view]: 0.8 }), mayOpen('front_desk'));
      expect(ranked, view).toBeNull();
    }
  });

  it('gives none for off-topic text', () => {
    expect(rankViews(intentsFor('owner'), answers(SOMETHING, { Payments: 0.9 }, 0.1), mayOpen('owner'))).toBeNull();
  });

  it('gives none below the view link cut-off, or when No page ranks with the view', () => {
    const below = INTENT_THRESHOLDS.viewLink - 0.05;
    expect(rankViews(intentsFor('owner'), answers(SOMETHING, { Payments: below }), mayOpen('owner'))).toBeNull();
    expect(rankViews(intentsFor('owner'), answers(SOMETHING, { Payments: 0.45, [NO_VIEW]: 0.45 }), mayOpen('owner'))).toBeNull();
  });

  it('links a view that needs an id, such as one member, to its list view', () => {
    expect(rankViews(intentsFor('owner'), answers(SOMETHING, { Member: 0.8 }), mayOpen('owner'))?.id).toBe('members');
    expect(rankViews(intentsFor('owner'), answers(SOMETHING, { 'Payment run': 0.8 }), mayOpen('owner'))?.id).toBe('payments');
  });
});

describe('a view link', () => {
  const view = (id: string) => {
    const entry = viewById(id);
    if (entry === undefined) throw new Error(`no view ${id}`);
    return entry;
  };

  it('opens the view’s page, named as the nav names it', () => {
    expect(viewLink(view('payments'), '')).toEqual({ viewId: 'payments', name: 'Payments', area: 'Payments', href: '/app/payments' });
  });

  it('opens Members searched for the member lookup’s words, as Show all in Members does', () => {
    expect(viewLink(view('members'), 'sara lind').href).toBe('/app/members?q=sara+lind');
  });

  it('opens Members unsearched when no member is named, and never searches another view', () => {
    expect(viewLink(view('members'), '').href).toBe('/app/members');
    expect(viewLink(view('classes'), 'sara lind').href).toBe('/app/classes');
  });

  it('reads "Open " plus the view’s name', () => {
    expect(viewLinkLabel({ name: 'Classes' })).toBe('Open Classes');
  });

  it('draws the link and a Wrong? at its foot', () => {
    const html = renderToStaticMarkup(
      createElement(ViewLinkView, {
        link: viewLink(view('classes'), ''),
        onLeave: () => undefined,
        onReport: () => undefined,
      }),
    );
    expect(html).toContain('href="/app/classes"');
    expect(html).toContain('Open Classes');
    expect(html).toContain('Wrong?');
    expect(html).toContain('aria-label="View link"');
  });
});

// ---------------------------------------------------------------------------
// The fake engine answering the view question from the words
// ---------------------------------------------------------------------------

describe('the fake intent engine and the view question', () => {
  it('ranks the view whose name the text says first', async () => {
    const outcome = await createFakeIntentEngine().decide({
      text: 'show payments',
      questions: buildChooseQuestions(INTENT_CATALOGUE, VIEW_MAP),
    });
    if (!outcome.ok) throw new Error('no answer');
    const view = outcome.answers[VIEW_QUESTION];
    if (view?.type !== 'choice') throw new Error('no view answer');
    const [top] = Object.entries(view.probabilities).sort(([, a], [, b]) => b - a);
    expect(top?.[0]).toBe('Payments');
  });

  it('takes a scripted text for a view, as the scenarios’ Givens say', async () => {
    const outcome = await createFakeIntentEngine({
      script: { answers: [{ text: 'visa betalningar', decide: { [VIEW_QUESTION]: { Payments: 0.8 } } }] },
    }).decide({ text: 'visa betalningar', questions: buildChooseQuestions(INTENT_CATALOGUE, VIEW_MAP) });
    if (!outcome.ok) throw new Error('no answer');
    expect(outcome.answers[VIEW_QUESTION]).toMatchObject({ type: 'choice', probabilities: { Payments: 0.8 } });
  });
});

// ---------------------------------------------------------------------------
// The ask, with the scriptable fake against a seeded database
// ---------------------------------------------------------------------------

describe('an ask with no intent card', () => {
  let dir: string;
  let connection: Connection;
  let puls: string;
  let member: string;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'beefcake-intent-view-map-'));
    const path = join(dir, 'intent-view-map.db');
    runMigrations(path);
    connection = openDatabase(path);
    seedDatabase(connection, { today: PINNED_TODAY, seed: 'intent-view-map-test', scale: SCALES.tiny });
    puls = (connection.sqlite.prepare('select id from tenants where name = ?').get('Puls Träning') as { id: string }).id;
    member = (
      connection.sqlite.prepare('select name from members where tenant_id = ? order by id limit 1').get(puls) as { name: string }
    ).name.toLowerCase();
  });

  afterAll(() => {
    connection.sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  });

  /** The scenarios' Given: "the intent engine takes <text> for <entry> and <view>". */
  function takes(text: string, intent: Record<string, number>, view?: Record<string, number>): FakeIntentScript {
    return {
      answers: [
        {
          text,
          decide: {
            [ON_TOPIC_QUESTION]: 0.95,
            [INTENT_QUESTION]: intent,
            ...(view === undefined ? {} : { [VIEW_QUESTION]: view }),
          },
        },
      ],
    };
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

  it('offers the owner Open Payments for a text taken for the view Payments', async () => {
    const text = 'visa betalningar';
    const { outcome } = await ask(text, takes(text, SOMETHING, { Payments: 0.8 }), { role: 'owner' });
    expect(outcome.cards).toEqual([]);
    expect(outcome.view).toEqual({ viewId: 'payments', name: 'Payments', area: 'Payments', href: '/app/payments' });
  });

  it('offers the front desk no view link to Payments', async () => {
    const text = 'visa betalningar';
    const { outcome } = await ask(text, takes(text, SOMETHING, { Payments: 0.8 }));
    expect(outcome.cards).toEqual([]);
    expect(outcome.view).toBeUndefined();
  });

  it('offers the front desk neither an intent card nor a link for changing a setting', async () => {
    const text = 'uppsägningstid 60 dagar';
    const { outcome } = await ask(text, takes(text, { 'Change a setting': 0.8 }, { Settings: 0.8 }));
    expect(outcome.cards).toEqual([]);
    expect(outcome.view).toBeUndefined();
  });

  it('offers nothing for a text taken for Something else and no view', async () => {
    const text = 'flytta alla pass till nästa vecka';
    const { outcome } = await ask(text, takes(text, SOMETHING, { [NO_VIEW]: 0.8 }), { role: 'owner' });
    expect(outcome.cards).toEqual([]);
    expect(outcome.view).toBeUndefined();
  });

  it('offers Open Classes for a text taken for the signpost Book a class', async () => {
    const text = 'book erik on spinning tomorrow';
    const { outcome } = await ask(text, takes(text, { 'Book a class': 0.8 }));
    expect(outcome.cards).toEqual([]);
    expect(outcome.signpost).toBe('book-class');
    expect(outcome.view).toMatchObject({ viewId: 'classes', name: 'Classes', href: '/app/classes' });
  });

  it('offers the front desk the Overview for who has not paid', async () => {
    const text = 'vilka har inte betalat';
    const { outcome } = await ask(text, takes(text, { 'Who has not paid': 0.8 }));
    expect(outcome.view).toMatchObject({ viewId: 'overview', name: 'Overview', href: '/app' });
  });

  it('opens Members searched for the member named, for giving notice', async () => {
    const text = `säg upp ${member}`;
    const { outcome } = await ask(text, takes(text, { 'Give notice on a subscription': 0.8 }));
    expect(outcome.view?.viewId).toBe('members');
    const searched = new URL(outcome.view?.href ?? '', 'http://localhost').searchParams.get('q') ?? '';
    expect(searched).not.toBe('');
    expect(member).toContain(searched.split(' ')[0]);
  });

  it('opens Members unsearched for giving notice when no member is named', async () => {
    const text = 'säg upp medlemskapet';
    const { outcome } = await ask(text, takes(text, { 'Give notice on a subscription': 0.8 }));
    expect(outcome.view?.href).toBe('/app/members');
  });

  it('offers no view link when an intent card is shown', async () => {
    const text = `freeze ${member} 2 months injury`;
    const { outcome } = await ask(text, takes(text, { 'Freeze a subscription': 0.8 }, { Members: 0.8 }));
    expect(outcome.cards.map((card) => card.intentId)).toEqual(['freeze-subscription']);
    expect(outcome.view).toBeUndefined();
  });

  it('asks the view question in step 1, beside the intent question', async () => {
    const text = 'visa betalningar';
    const { engine } = await ask(text, takes(text, SOMETHING, { Payments: 0.8 }), { role: 'owner' });
    const view = (engine.calls[0]?.asked as DecisionQuestions | undefined)?.[VIEW_QUESTION];
    expect(view?.type === 'choice' ? Object.keys(view.options) : []).toEqual([...VIEW_MAP.map((entry) => entry.name), NO_VIEW]);
    expect(engine.calls).toHaveLength(1);
  });

  it('gives the measurement the view the link opens', async () => {
    const text = 'visa betalningar';
    const measured = measuredAsk({
      scope: tenantScope(puls, { db: connection.db }),
      engine: createFakeIntentEngine({ script: takes(text, SOMETHING, { Payments: 0.8 }) }),
      today: PINNED_TODAY,
    });
    expect(await measured(text)).toMatchObject({ ok: true, answer: { firstCard: null, view: 'payments' } });
  });
});

// ---------------------------------------------------------------------------
// Wrong? on a view link
// ---------------------------------------------------------------------------

describe('Wrong? on a view link', () => {
  let dir: string;
  let connection: Connection;
  let scope: TenantScope;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'beefcake-intent-view-wrong-'));
    const path = join(dir, 'intent-view-wrong.db');
    runMigrations(path);
    connection = openDatabase(path);
    seedDatabase(connection, { today: PINNED_TODAY, seed: 'intent-view-wrong-test', scale: SCALES.tiny });
    const puls = (connection.sqlite.prepare('select id from tenants where name = ?').get('Puls Träning') as { id: string }).id;
    scope = tenantScope(puls, { db: connection.db, actorId: 'usr_frontdesk', actorRole: 'front_desk' });
    tenantsRepo.setSetting(scope, 'flag_intent_box', 'true', AT);
  });

  afterAll(() => {
    connection.sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const events = () =>
    observabilityRepo.listEvents(scope, { action: 'intent.dismissed' }).length +
    observabilityRepo.listEvents(scope, { action: 'intent.confirmed' }).length;

  it('scores its ask’s trace reported and records no event', async () => {
    const before = events();
    const outcome = recordUsage(scope, {
      role: 'front_desk',
      body: { event: 'view-reported', viewId: 'classes', traceId: TRACE_ID },
      at: AT,
    });
    expect(outcome.ok).toBe(true);
    const log = createFakeTraceLog();
    if (outcome.ok && outcome.score !== undefined) await sendScore(log, outcome.score);
    expect(log.scores).toEqual([{ id: `${TRACE_ID}-outcome`, traceId: TRACE_ID, name: 'outcome', value: 'reported' }]);
    expect(events()).toBe(before);
  });

  it('refuses a view that is not in the view map, or one with no trace to score', () => {
    for (const body of [
      { event: 'view-reported', viewId: 'bookings', traceId: TRACE_ID },
      { event: 'view-reported', viewId: 'classes' },
    ]) {
      const outcome = recordUsage(scope, { role: 'front_desk', body, at: AT });
      expect(outcome.ok, JSON.stringify(body)).toBe(false);
    }
  });

  it('refuses a view the role may not open', () => {
    const outcome = recordUsage(scope, {
      role: 'front_desk',
      body: { event: 'view-reported', viewId: 'payments', traceId: TRACE_ID },
      at: AT,
    });
    expect(outcome.ok).toBe(false);
  });

  it('is sent by the tracker with the trace of the answer that offered the link', () => {
    const sent: unknown[] = [];
    const usage = createUsageTracker((event) => sent.push(event), () => 0);
    usage.reportedView('classes', TRACE_ID);
    expect(sent).toEqual([{ event: 'view-reported', viewId: 'classes', traceId: TRACE_ID }]);
  });

  it('sends nothing when the answer carried no trace', () => {
    const sent: unknown[] = [];
    const usage = createUsageTracker((event) => sent.push(event), () => 0);
    usage.reportedView('classes');
    expect(sent).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Scoring view phrases in the measurement
// ---------------------------------------------------------------------------

const payments: Phrase = {
  lang: 'sv',
  kind: 'view',
  text: 'visa betalningar',
  expect: null,
  view: 'payments',
  mustPass: true,
  source: 'written',
  split: 'held-out',
};
const profile: Phrase = { ...payments, text: 'gå till eriks profil', view: 'member' };
const freeze: Phrase = {
  lang: 'sv',
  kind: 'full',
  text: 'frys sara lind 2 månader skada',
  expect: 'freeze-subscription',
  mustPass: false,
  source: 'written',
  split: 'tuning',
};

const answered = (view: string | null, firstCard: string | null = null): Answer => ({ firstCard, typed: [], signpost: null, view });

describe('scoring a view phrase on its view link', () => {
  it('counts a link to the expected view as the right view link', () => {
    expect(scoreAnswer(payments, answered('payments'))).toMatchObject({ rightCardDecision: 1, rightView: 1 });
  });

  it('counts another view or no link as the wrong view link, but still as no card', () => {
    for (const got of ['reports', null]) {
      expect(scoreAnswer(payments, answered(got)), String(got)).toMatchObject({ rightCardDecision: 1, rightView: 0 });
    }
  });

  it('expects the list view for a view phrase about a view that needs an id', () => {
    expect(expectedView(profile)).toBe('members');
    expect(scoreAnswer(profile, answered('members')).rightView).toBe(1);
  });

  it('gives no view score to a phrase of another kind', () => {
    expect(scoreAnswer(freeze, answered(null, 'freeze-subscription'))).not.toHaveProperty('rightView');
  });

  it('reads the view link beside the intent cards of an ask', () => {
    expect(answerOf([], null, 'payments')).toEqual({ firstCard: null, typed: [], signpost: null, view: 'payments' });
    expect(answerOf([]).view).toBeNull();
  });

  it('counts per language how many view asks linked the expected view', () => {
    const asks: ScoredAsk[] = [
      { lang: 'sv', kind: 'view', scores: scoreAnswer(payments, answered('payments')) },
      { lang: 'sv', kind: 'view', scores: scoreAnswer(payments, answered(null)) },
      { lang: 'sv', kind: 'view', scores: null },
      { lang: 'sv', kind: 'full', scores: scoreAnswer(freeze, answered(null, 'freeze-subscription')) },
      { lang: 'en', kind: 'view', scores: scoreAnswer(profile, answered('members')) },
    ];
    expect(viewLinksByLanguage(asks)).toEqual([
      { lang: 'sv', asks: 3, right: 1 },
      { lang: 'en', asks: 1, right: 1 },
    ]);
  });

  it('reports the view links per language and a wrong one in the summary, without failing must-pass', async () => {
    // A tuning phrase: held-out phrases are never named in the summary (BCPLA-111).
    const measurement = await runMeasurement({
      phrases: [{ ...payments, split: 'tuning' }],
      runs: 1,
      ask: () => Promise.resolve({ ok: true, answer: answered(null), cards: [], calls: [] }),
      log: null,
      versions: { decide: 'fake', read: 'fake' },
      day: '2026-12-01',
    });
    expect(measurement.mustPass.failures).toEqual([]);
    expect(measurement.viewLinks).toEqual([{ lang: 'sv', asks: 1, right: 0 }]);
    const summary = measurementSummary(measurement, 'result.json');
    expect(summary).toContain('## View links');
    expect(summary).toContain('- sv: 0 of 1');
    expect(summary).toContain('expected view link `payments`, got no view link');
  });
});

// The intents the front desk may do are not every intent: Change a setting is one it may not.
it('the front desk may not change a setting, which the not-allowed cases above rely on', () => {
  expect(intentsFor('front_desk').map((intent) => intent.id)).not.toContain('change-setting');
  expect(INTENTS.map((intent) => intent.id)).toContain('change-setting');
});
