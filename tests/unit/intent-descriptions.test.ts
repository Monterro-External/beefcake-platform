/**
 * Every description in the intent catalogue follows one template (ADR-0011,
 * BCPLA-113): the task in the glossary's words; "Staff may write: …" with the
 * words staff type for it in each language, taken from tuning phrases; and,
 * only for an entry the measurement shows confused, "Not this task: …" naming
 * the other. Three to five sentences. The measurement summary lists the
 * confused pairs it found.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { INTENT_CATALOGUE, VIEW_MAP } from '@/domain/intent-catalogue';
import {
  type ConfusableAsk,
  confusedPairs,
  descriptionProblems,
  descriptionSentences,
  entryOfPhrase,
  viewOfPhrase,
} from '@/domain/intent-descriptions';
import type { Phrase } from '@/domain/intent-evals';
import { measurementSummary, runMeasurement } from '@/intent-measure/run';

const PHRASES = (
  JSON.parse(readFileSync(join(process.cwd(), 'tests', 'intent-phrases', 'phrases.json'), 'utf8')) as {
    phrases: Phrase[];
  }
).phrases;

function phrase(over: Partial<Phrase>): Phrase {
  return { lang: 'sv', kind: 'full', text: 'frys anna', expect: 'freeze', mustPass: false, source: 'written', split: 'tuning', ...over };
}

const STAFF_WORDS = 'Staff may write: sv "frys"; no "frys"; fi "jäädytä"; da "frys"; en "freeze".';

/** Tuning phrases for the entry `freeze` in every language, and one held-out. */
const FREEZE_PHRASES: Phrase[] = [
  phrase({ lang: 'sv', text: 'frys anna 2 månader' }),
  phrase({ lang: 'no', text: 'frys kari' }),
  phrase({ lang: 'fi', text: 'jäädytä anna' }),
  phrase({ lang: 'da', text: 'frys mette' }),
  phrase({ lang: 'en', text: 'freeze anna' }),
  phrase({ lang: 'en', text: 'pause anna for a month', split: 'held-out' }),
  phrase({ lang: 'en', text: 'find anna', expect: 'find' }),
];

function entry(description: string, over: { id?: string; name?: string } = {}) {
  return { id: over.id ?? 'freeze', name: over.name ?? 'Freeze a subscription', description };
}
const FIND = { id: 'find', name: 'Find a member', description: '' };

/** The problems of a description for the entry `freeze`, alone in its catalogue. */
function problems(description: string) {
  return descriptionProblems([entry(description)], FREEZE_PHRASES);
}

describe('the sentences of a description', () => {
  it('end at a full stop before a capital letter, not inside the quoted words staff may write', () => {
    expect(
      descriptionSentences('Staff want to freeze. Staff may write: sv "uppsägn. tid", "1. december"; en "Freeze. Now". Not this task: Find a member.'),
    ).toEqual(['Staff want to freeze.', 'Staff may write: sv "uppsägn. tid", "1. december"; en "Freeze. Now".', 'Not this task: Find a member.']);
  });
});

describe('a catalogue description', () => {
  it('follows the template with the task, the words staff may write in every language, and Not this task naming an entry', () => {
    const freeze = entry(`Staff want to freeze a subscription. It pauses billing. ${STAFF_WORDS} Not this task: Find a member.`);
    expect(descriptionProblems([freeze, FIND], FREEZE_PHRASES).filter((p) => p.entry === 'freeze')).toEqual([]);
  });

  it('has at least three sentences', () => {
    expect(problems(`Staff want to freeze a subscription. ${STAFF_WORDS}`)).toEqual([
      expect.objectContaining({ entry: 'freeze', kind: 'sentences' }),
    ]);
  });

  it('has at most five sentences', () => {
    expect(problems(`One. Two. Three. Four. Five. ${STAFF_WORDS}`)).toEqual([
      expect.objectContaining({ entry: 'freeze', kind: 'sentences' }),
    ]);
  });

  it('has a Staff may write sentence', () => {
    expect(problems('Staff want to freeze a subscription. It pauses billing. Binding is pushed out.').map((p) => p.kind)).toEqual([
      'staff-may-write',
    ]);
  });

  it('gives words staff may write in each of the five languages', () => {
    expect(
      problems('Staff want to freeze a subscription. It pauses billing. Staff may write: sv "frys"; no "frys"; da "frys"; en "freeze".'),
    ).toEqual([expect.objectContaining({ kind: 'language', detail: expect.stringContaining('fi') })]);
  });

  it('takes the words staff may write from tuning phrases of the same entry and language', () => {
    const fromHeldOut = problems(
      'Staff want to freeze a subscription. It pauses billing. Staff may write: sv "frys"; no "frys"; fi "jäädytä"; da "frys"; en "freeze", "pause".',
    );
    expect(fromHeldOut).toEqual([expect.objectContaining({ kind: 'not-from-tuning', detail: expect.stringContaining('pause') })]);

    const fromAnotherEntry = problems(
      'Staff want to freeze a subscription. It pauses billing. Staff may write: sv "frys"; no "frys"; fi "jäädytä"; da "frys"; en "freeze", "find".',
    );
    expect(fromAnotherEntry).toEqual([expect.objectContaining({ kind: 'not-from-tuning', detail: expect.stringContaining('find') })]);

    const fromAnotherLanguage = problems(
      'Staff want to freeze a subscription. It pauses billing. Staff may write: sv "frys", "jäädytä"; no "frys"; fi "jäädytä"; da "frys"; en "freeze".',
    );
    expect(fromAnotherLanguage).toEqual([
      expect.objectContaining({ kind: 'not-from-tuning', detail: expect.stringContaining('jäädytä') }),
    ]);
  });

  it('names in Not this task only entries that exist, and never itself', () => {
    expect(problems(`Staff want to freeze a subscription. ${STAFF_WORDS} Not this task: Cancel a subscription.`)).toEqual([
      expect.objectContaining({ kind: 'not-this-task', detail: expect.stringContaining('Cancel a subscription') }),
    ]);
    expect(problems(`Staff want to freeze a subscription. ${STAFF_WORDS} Not this task: Freeze a subscription.`)).toEqual([
      expect.objectContaining({ kind: 'not-this-task' }),
    ]);
  });

  it('may name several entries in Not this task, joined by or', () => {
    const third = { id: 'end', name: 'End a freeze', description: '' };
    const freeze = entry(`Staff want to freeze a subscription. ${STAFF_WORDS} Not this task: Find a member or End a freeze.`);
    expect(descriptionProblems([freeze, FIND, third], FREEZE_PHRASES).filter((p) => p.entry === 'freeze')).toEqual([]);
  });

  it('puts the task first and Not this task last', () => {
    expect(problems(`${STAFF_WORDS} Staff want to freeze a subscription. It pauses billing.`).map((p) => p.kind)).toEqual(['order']);
    expect(
      descriptionProblems(
        [entry(`Staff want to freeze a subscription. Not this task: Find a member. ${STAFF_WORDS}`), FIND],
        FREEZE_PHRASES,
      )
        .filter((p) => p.entry === 'freeze')
        .map((p) => p.kind),
    ).toEqual(['order']);
  });
});

describe('the view a phrase is for', () => {
  it('is the view a view phrase asks for, as written, even one that needs an id', () => {
    expect(viewOfPhrase(phrase({ kind: 'view', expect: null, view: 'payment-run' }))).toBe('payment-run');
  });

  it('is none for every other phrase kind', () => {
    expect(viewOfPhrase(phrase({ kind: 'full' }))).toBeNull();
    expect(viewOfPhrase(phrase({ kind: 'no-intent', expect: null, signpost: 'book-class' }))).toBeNull();
  });
});

describe('a view description', () => {
  it('takes its staff words from the tuning phrases of its own view', () => {
    const view = {
      id: 'reports',
      name: 'Reports',
      description: 'Reports on the gym. Reading them changes nothing. Staff may write: sv "rapporterna"; no "rapportene"; fi "raportit"; da "rapporterne"; en "reports", "settings".',
    };
    const phrases = [
      ...(['sv', 'no', 'fi', 'da', 'en'] as const).map((lang) =>
        phrase({ lang, kind: 'view', expect: null, view: 'reports', text: { sv: 'visa rapporterna', no: 'vis rapportene', fi: 'näytä raportit', da: 'vis rapporterne', en: 'show the reports' }[lang] }),
      ),
      phrase({ lang: 'en', kind: 'view', expect: null, view: 'settings', text: 'open settings' }),
    ];
    expect(descriptionProblems([view], phrases, viewOfPhrase)).toEqual([
      expect.objectContaining({ entry: 'reports', kind: 'not-from-tuning', detail: expect.stringContaining('settings') }),
    ]);
  });
});

describe('the entry a phrase is for', () => {
  it('is the expected intent of a full, unusual or half-typed phrase', () => {
    expect(entryOfPhrase(phrase({ kind: 'unusual', expect: 'end-freeze' }))).toBe('end-freeze');
  });

  it('is the signpost of a no intent phrase, or Something else when it names none', () => {
    expect(entryOfPhrase(phrase({ kind: 'no-intent', expect: null, signpost: 'book-class' }))).toBe('book-class');
    expect(entryOfPhrase(phrase({ kind: 'no-intent', expect: null }))).toBe('something-else');
  });

  it('is Something else for a view phrase: no intent and no signpost is its task', () => {
    expect(entryOfPhrase(phrase({ kind: 'view', expect: null, view: 'reports' }))).toBe('something-else');
  });

  it('is none for a not allowed, off-topic or nonsense phrase', () => {
    for (const kind of ['not-allowed', 'off-topic', 'nonsense'] as const) {
      expect(entryOfPhrase(phrase({ kind, expect: null })), kind).toBeNull();
    }
  });
});

describe('the descriptions of the intent catalogue', () => {
  it('every one follows the template, with staff words from the phrase set’s tuning phrases', () => {
    expect(descriptionProblems(INTENT_CATALOGUE, PHRASES)).toEqual([]);
  });

  it('of the view map follow it too, with staff words from the tuning view phrases for each view', () => {
    expect(descriptionProblems(VIEW_MAP, PHRASES, viewOfPhrase)).toEqual([]);
  });
});

function ask(over: Partial<ConfusableAsk>): ConfusableAsk {
  return { kind: 'full', expect: 'show-subscription', split: 'tuning', ok: true, firstCard: 'show-subscription', signpost: null, ...over };
}

describe('the confused pairs of a measurement', () => {
  it('count the tuning asks whose first card or signpost was another entry than expected, most first', () => {
    const asks = [
      ask({ firstCard: null, signpost: 'give-notice' }),
      ask({ firstCard: null, signpost: 'give-notice' }),
      ask({ firstCard: 'find-member' }),
      ask({ kind: 'no-intent', expect: null, expectSignpost: 'book-class', firstCard: null, signpost: 'something-else' }),
      ask({ kind: 'no-intent', expect: null, expectSignpost: 'give-notice', firstCard: 'show-subscription', signpost: null }),
    ];
    expect(confusedPairs(asks)).toEqual([
      { expected: 'show-subscription', got: 'give-notice', asks: 2 },
      { expected: 'book-class', got: 'something-else', asks: 1 },
      { expected: 'give-notice', got: 'show-subscription', asks: 1 },
      { expected: 'show-subscription', got: 'find-member', asks: 1 },
    ]);
  });

  it('leave out right asks, asks that opened nothing, unanswered asks and held-out asks', () => {
    expect(
      confusedPairs([
        ask({}),
        ask({ firstCard: null, signpost: null }),
        ask({ ok: false, firstCard: null }),
        ask({ split: 'held-out', firstCard: 'find-member' }),
        ask({ kind: 'no-intent', expect: null, expectSignpost: 'book-class', firstCard: null, signpost: 'book-class' }),
      ]),
    ).toEqual([]);
  });

  it('leave out phrases with no entry to confuse: view, not allowed, off-topic and nonsense', () => {
    expect(
      confusedPairs([
        ask({ kind: 'view', expect: null, firstCard: 'find-member' }),
        ask({ kind: 'off-topic', expect: null, firstCard: 'find-member' }),
      ]),
    ).toEqual([]);
  });
});

describe('the measurement summary', () => {
  it('lists the confused pairs of the tuning asks', async () => {
    const show = phrase({ lang: 'da', text: 'vis mettes medlemskab', expect: 'show-subscription', mustPass: false });
    const measurement = await runMeasurement({
      phrases: [show],
      runs: 2,
      ask: () => Promise.resolve({ ok: true, answer: { firstCard: null, typed: [], signpost: 'give-notice' }, cards: [], calls: [] }),
      log: null,
      versions: { decide: 'fake', read: 'fake' },
      day: '2026-12-01',
    });
    const summary = measurementSummary(measurement, 'result.json');
    expect(summary).toContain('## Confused pairs');
    expect(summary).toContain('- `show-subscription` taken for `give-notice`: 2 asks.');
  });
});
