/**
 * The intent box's log (BCPLA-98), the pure part: the mask every string passes
 * before it leaves for Langfuse, the trace one ask becomes, and which traces
 * are past the 30 days they are kept.
 */

import { describe, expect, it } from 'vitest';
import {
  type AskToLog,
  INTENT_ASK_TRACE,
  type LookedUp,
  askTrace,
  isPastRetention,
  maskPersonalData,
} from '@/domain/intent-log';
import type { CardField, IntentCard } from '@/domain/intents';

const NOBODY: LookedUp = { names: [], words: [] };
const SARA: LookedUp = { names: ['Sara Lind'], words: ['sara', 'lind'] };

describe('the mask', () => {
  it('replaces a looked-up member name with [member]', () => {
    expect(maskPersonalData('freeze Sara Lind 2 months injury', SARA)).toBe('freeze [member] 2 months injury');
  });

  it('replaces the typed start of a name that found members', () => {
    expect(maskPersonalData('freeze sar lin 2 months', { names: ['Sara Lind'], words: ['sar', 'lin'] })).toBe(
      'freeze [member] 2 months',
    );
  });

  it('replaces a name typed with a trailing s', () => {
    expect(maskPersonalData('annas subscription', { names: [], words: ['anna'] })).toBe('[member] subscription');
  });

  it('replaces a first name that points at too many members to list', () => {
    expect(maskPersonalData('find anna', { names: [], words: ['anna'] })).toBe('find [member]');
  });

  it('replaces every looked-up name in a text with several', () => {
    const lookedUp = { names: ['Sara Lind', 'Åsa Öberg-Ström'], words: [] };
    expect(maskPersonalData('Sara Lind, Solna, joined 2021 or Åsa Öberg-Ström?', lookedUp)).toBe(
      '[member], Solna, joined 2021 or [member]?',
    );
  });

  it('replaces a name whatever its case', () => {
    expect(maskPersonalData('SARA LIND and sara', SARA)).toBe('[member] and [member]');
  });

  it('leaves a word that only contains a name alone', () => {
    expect(maskPersonalData('lindholm blinds', { names: ['Sara Lind'], words: [] })).toBe('lindholm blinds');
  });

  it('replaces an email address with [email]', () => {
    expect(maskPersonalData('find sara.lind+gym@example.se now', NOBODY)).toBe('find [email] now');
  });

  it('replaces an email address before the name inside it', () => {
    expect(maskPersonalData('sara.lind@example.se', SARA)).toBe('[email]');
  });

  it.each([
    ['+46701234567'],
    ['0701234567'],
    ['070-123 45 67'],
    ['+46 70 123 45 67'],
    ['+358401234567'],
  ])('replaces the phone number %s with [phone]', (phone) => {
    expect(maskPersonalData(`call ${phone} today`, NOBODY)).toBe('call [phone] today');
  });

  it('replaces a card id with [card]', () => {
    expect(maskPersonalData('who holds card_00001a2 and CARD_00009ZZ', NOBODY)).toBe('who holds [card] and [card]');
  });

  it('leaves a length, a year and a plain date alone', () => {
    const text = 'freeze 14 days from 2026-09-01, joined 2021, notice period 60 days';
    expect(maskPersonalData(text, NOBODY)).toBe(text);
  });

  it('leaves text with nothing personal as it is', () => {
    expect(maskPersonalData('how many members are frozen', NOBODY)).toBe('how many members are frozen');
  });

  it('does not mask its own placeholders for a member named after one', () => {
    expect(maskPersonalData('mail a@b.se', { names: ['Email Card'], words: [] })).toBe('mail [email]');
  });
});

function field(over: Partial<CardField>): CardField {
  return {
    id: 'member',
    label: 'Member',
    kind: 'member',
    required: true,
    state: 'filled',
    value: null,
    valueLabel: null,
    detail: null,
    pinned: false,
    candidates: [],
    options: [],
    hint: null,
    min: null,
    max: null,
    unit: null,
    ...over,
  };
}

function card(over: Partial<IntentCard>): IntentCard {
  return {
    intentId: 'freeze-subscription',
    name: 'Freeze a subscription',
    area: 'Members',
    kind: 'do',
    probability: 0.91,
    fields: [],
    consequence: null,
    comparison: null,
    personalDataNotice: null,
    refusal: null,
    confirm: null,
    answer: null,
    ...over,
  } as IntentCard;
}

function ask(over: Partial<AskToLog> = {}): AskToLog {
  return {
    id: 'trace-1',
    at: new Date('2026-08-26T08:00:00.000Z'),
    tenantId: 'ten_000000b',
    staffUserId: 'usr_0000007',
    text: 'freeze sara lind 2 months',
    lookedUp: SARA,
    answer: {
      available: true,
      cards: [
        card({
          fields: [
            field({ value: 'mem_1', valueLabel: 'Sara Lind', detail: 'Solna, joined 2021' }),
            field({
              id: 'length',
              label: 'Length',
              kind: 'number',
              state: 'suggested',
              candidates: [{ value: '2', label: '2 months', detail: null }],
            }),
            field({ id: 'reason', label: 'Reason', kind: 'choice', state: 'skeleton', required: false }),
          ],
          consequence: "Sara Lind's subscription is frozen 2 months.",
        }),
        card({ intentId: 'change-setting', name: 'Change a setting', probability: 0.3 }),
      ],
    },
    calls: [
      {
        model: 'decide',
        engine: 'live-intent-engine',
        version: 'jev-1.14.0',
        ok: true,
        tokens: 212,
        elapsedMs: 140,
      },
    ],
    versions: { decide: 'jev-1.14.0', read: 'deepseek-v4.1-flash-1017' },
    ...over,
  };
}

describe('the trace of an ask', () => {
  it('is filed under the tenant id, so a tenant is deleted in one call', () => {
    const trace = askTrace(ask());
    expect(trace.userId).toBe('ten_000000b');
    expect(trace.name).toBe(INTENT_ASK_TRACE);
    expect(trace.id).toBe('trace-1');
    expect(trace.at).toBe('2026-08-26T08:00:00.000Z');
  });

  it('carries the staff user, the intent, the field states and the model versions as metadata', () => {
    expect(askTrace(ask()).metadata).toEqual({
      staff_user_id: 'usr_0000007',
      available: true,
      intent: 'freeze-subscription',
      field_states: {
        'freeze-subscription': { member: 'filled', length: 'suggested', reason: 'skeleton' },
        'change-setting': {},
      },
      model_versions: { decide: 'jev-1.14.0', read: 'deepseek-v4.1-flash-1017' },
    });
  });

  it('has no intent when no intent card was shown', () => {
    const trace = askTrace(ask({ answer: { available: true, cards: [] } }));
    expect(trace.metadata.intent).toBeNull();
    expect(trace.metadata.field_states).toEqual({});
  });

  it('says so when the engine was unavailable', () => {
    const trace = askTrace(
      ask({
        answer: { available: false },
        calls: [
          { model: 'decide', engine: 'live-intent-engine', version: 'jev-1.14.0', ok: false, reason: 'unavailable', status: 429, elapsedMs: 31 },
        ],
      }),
    );
    expect(trace.metadata.available).toBe(false);
    expect(trace.calls).toEqual([
      { model: 'decide', version: 'jev-1.14.0', engine: 'live-intent-engine', ok: false, reason: 'unavailable', status: 429, tokens: null, elapsedMs: 31 },
    ]);
  });

  it('masks the typed text', () => {
    expect(askTrace(ask()).input).toBe('freeze [member] 2 months');
  });

  it('masks the candidates and values of each intent card', () => {
    const trace = askTrace(
      ask({
        lookedUp: { names: ['Sara Lind', 'Sara Lindqvist'], words: ['sara', 'lind'] },
        answer: {
          available: true,
          cards: [
            card({
              fields: [
                field({
                  state: 'candidates',
                  candidates: [
                    { value: 'mem_1', label: 'Sara Lind', detail: 'Solna, joined 2021' },
                    { value: 'mem_2', label: 'Sara Lindqvist', detail: 'Solna, joined 2019' },
                  ],
                }),
              ],
            }),
          ],
        },
      }),
    );
    expect(trace.output).toEqual([
      {
        intent: 'freeze-subscription',
        probability: 0.91,
        fields: [{ id: 'member', state: 'candidates', value: null, candidates: ['[member]', '[member]'] }],
        refused: false,
      },
    ]);
  });

  it('masks a member picked by hand, whom the typed words did not find', () => {
    const trace = askTrace(
      ask({
        text: 'freeze 2 months',
        lookedUp: NOBODY,
        answer: {
          available: true,
          cards: [card({ fields: [field({ value: 'mem_9', valueLabel: 'Yngve Frostbitten', pinned: true })] })],
        },
      }),
    );
    expect(JSON.stringify(trace)).not.toContain('Yngve');
    expect(JSON.stringify(trace)).not.toContain('Frostbitten');
  });

  it('masks the typed details read for a new member, who no lookup knows', () => {
    const trace = askTrace(
      ask({
        text: 'register Erik Holm erik.holm@example.se +46701234567 Solna',
        lookedUp: NOBODY,
        answer: {
          available: true,
          cards: [
            card({
              intentId: 'register-member',
              fields: [
                field({ id: 'name', kind: 'text', value: 'Erik Holm', valueLabel: 'Erik Holm' }),
                field({
                  id: 'email',
                  kind: 'text',
                  state: 'suggested',
                  candidates: [{ value: 'erik.holm@example.se', label: 'erik.holm@example.se', detail: null }],
                }),
                field({ id: 'phone', kind: 'text', value: '+46701234567', valueLabel: '+46701234567' }),
                field({ id: 'site', kind: 'choice', value: 'sit_1', valueLabel: 'Solna' }),
              ],
            }),
          ],
        },
      }),
    );
    const sent = JSON.stringify(trace).toLowerCase();
    for (const personal of ['erik', 'holm', 'example.se', '4670']) expect(sent).not.toContain(personal);
    expect(trace.input).toBe('register [member] [email] [phone] Solna');
    expect(trace.output[0]?.fields.map((f) => f.value ?? f.candidates[0])).toEqual([
      '[member]',
      '[email]',
      '[phone]',
      'Solna',
    ]);
  });

  it('sends no name, email address, phone number or card id anywhere in the trace', () => {
    const trace = askTrace(
      ask({
        text: 'find sara lind sara.lind@example.se +46701234567 card_00001a2',
        answer: {
          available: true,
          cards: [
            card({
              intentId: 'find-member',
              kind: 'know',
              fields: [field({ value: 'mem_1', valueLabel: 'Sara Lind' })],
              answer: {
                kind: 'list',
                summary: '1 member',
                rows: [{ label: 'Sara Lind', detail: 'sara.lind@example.se, +46701234567, card_00001a2', href: '/app/members/mem_1' }],
                links: [],
              },
            }),
          ],
        },
      }),
    );
    const sent = JSON.stringify(trace).toLowerCase();
    for (const personal of ['sara', 'lind', 'example.se', '4670', 'card_0', 'mem_1']) expect(sent).not.toContain(personal);
    expect(trace.input).toBe('find [member] [email] [phone] [card]');
  });
});

describe('a trace past its 30 days', () => {
  const now = new Date('2026-03-31T02:00:00.000Z');

  it('is one older than 30 days', () => {
    expect(isPastRetention('2026-03-01T01:59:59.999Z', now)).toBe(true);
  });

  it('is not one exactly 30 days old, or younger', () => {
    expect(isPastRetention('2026-03-01T02:00:00.000Z', now)).toBe(false);
    expect(isPastRetention('2026-03-30T23:00:00.000Z', now)).toBe(false);
  });

  it('counts the 29th of February in a leap year', () => {
    const march30 = new Date('2028-03-30T02:00:00.000Z');
    expect(isPastRetention('2028-02-29T01:00:00.000Z', march30)).toBe(true);
    expect(isPastRetention('2028-02-29T03:00:00.000Z', march30)).toBe(false);
  });

  it('is never a timestamp that cannot be read', () => {
    expect(isPastRetention('not a time', now)).toBe(false);
  });
});
