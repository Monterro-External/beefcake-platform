/**
 * Speed and cost of the intent engine in a measurement (BCPLA-103): p50 and
 * p95 time and cost per 1,000 asks, per model and per language.
 */

import { describe, expect, it } from 'vitest';
import { type ModelPrice, costPerThousandAsks, percentile, speedAndCost } from '@/domain/intent-speed-cost';
import {
  FAKE_DECIDE_TOKENS,
  FAKE_READ_TOKENS,
  GRUNDEN_MODEL,
  INTENT_MODEL_PRICES,
  JEV_MODEL,
  createFakeIntentEngine,
  intentModelPrices,
} from '@/integrations';

const HALF: ModelPrice = { currency: 'USD', perMillionTokens: 0.5, placeholder: false };
const TWO: ModelPrice = { currency: 'USD', perMillionTokens: 2, placeholder: true };

describe('the cost of 1,000 asks', () => {
  it('comes from the tokens each ask used on average and the price per million tokens', () => {
    // 300 tokens an ask on average, 300,000 for 1,000 asks, at 0.50 a million.
    expect(costPerThousandAsks([200, 400], HALF)).toBeCloseTo(0.15, 10);
  });

  it('is unknown with no asks to average', () => {
    expect(costPerThousandAsks([], HALF)).toBeNull();
  });
});

describe('percentiles of the time an ask took', () => {
  it('take p50 and p95 by nearest rank over a known set of times, in any order', () => {
    const times = [20, 3, 17, 1, 9, 12, 5, 14, 2, 19, 7, 11, 16, 4, 10, 18, 6, 13, 15, 8];
    expect(percentile(times, 0.5)).toBe(10);
    expect(percentile(times, 0.95)).toBe(19);
  });

  it('are the one time there is, and unknown with none', () => {
    expect(percentile([240], 0.5)).toBe(240);
    expect(percentile([240], 0.95)).toBe(240);
    expect(percentile([], 0.5)).toBeNull();
  });
});

describe('each model’s speed and cost in a measurement', () => {
  const VERSIONS = { decide: 'jev-test', read: 'read-test' };
  const asks = [
    {
      lang: 'en',
      calls: [
        { model: 'decide', tokens: 200, elapsedMs: 100 },
        { model: 'read', tokens: 80, elapsedMs: 300 },
        { model: 'decide', tokens: 200, elapsedMs: 50 },
      ],
    },
    { lang: 'en', calls: [{ model: 'decide', tokens: 200, elapsedMs: 120 }] },
    { lang: 'sv', calls: [{ model: 'decide', tokens: null, elapsedMs: 200 }] },
  ] as const;

  it('times each model over the asks that called it, adding up an ask’s calls, over every language and per language', () => {
    const rows = speedAndCost(asks, VERSIONS, { decide: HALF, read: TWO });
    expect(rows.map((row) => [row.model, row.version, row.lang, row.p50Ms, row.p95Ms])).toEqual([
      ['decide', 'jev-test', null, 150, 200],
      ['decide', 'jev-test', 'en', 120, 150],
      ['decide', 'jev-test', 'sv', 200, 200],
      ['read', 'read-test', null, 300, 300],
      ['read', 'read-test', 'en', 300, 300],
      ['read', 'read-test', 'sv', null, null],
    ]);
  });

  it('costs each model over every ask whose tokens are known, an ask that never called it costing nothing', () => {
    const rows = speedAndCost(asks, VERSIONS, { decide: HALF, read: TWO });
    const cost = (model: string, lang: string | null): number | null =>
      rows.find((row) => row.model === model && row.lang === lang)?.costPerThousandAsks ?? null;
    // Decision model: the Swedish ask reported no tokens, so 400 and 200 tokens average 300.
    expect(cost('decide', null)).toBeCloseTo(0.15, 10);
    expect(cost('decide', 'en')).toBeCloseTo(0.15, 10);
    expect(cost('decide', 'sv')).toBeNull();
    // Generative model: 80, 0 and 0 tokens over three asks, at 2 a million.
    expect(cost('read', null)).toBeCloseTo(0.16 / 3, 10);
    expect(cost('read', 'en')).toBeCloseTo(0.08, 10);
    expect(cost('read', 'sv')).toBe(0);
    expect(rows.find((row) => row.model === 'read')).toMatchObject({ currency: 'USD', placeholderPrice: true });
    expect(rows.find((row) => row.model === 'decide')).toMatchObject({ currency: 'USD', placeholderPrice: false });
  });

  it('has no cost for a model whose version has no price', () => {
    const rows = speedAndCost(asks, VERSIONS, { decide: null, read: TWO });
    expect(rows.find((row) => row.model === 'decide')).toMatchObject({
      costPerThousandAsks: null,
      currency: null,
      placeholderPrice: false,
    });
  });
});

describe('the price of a pinned model version', () => {
  it('sits beside the pinned versions and prices both', () => {
    expect(intentModelPrices({ decide: JEV_MODEL, read: GRUNDEN_MODEL })).toEqual({
      decide: INTENT_MODEL_PRICES[JEV_MODEL],
      read: INTENT_MODEL_PRICES[GRUNDEN_MODEL],
    });
    expect(INTENT_MODEL_PRICES[JEV_MODEL]).toMatchObject({ currency: expect.any(String) as string });
  });

  it('leaves a version with no price unpriced, such as a candidate nobody has priced', () => {
    expect(intentModelPrices({ decide: JEV_MODEL, read: 'deepseek-v9-candidate' }).read).toBeNull();
  });

  it('prices the fake engine, so a run against it shows a cost', () => {
    expect(intentModelPrices(createFakeIntentEngine().versions).decide).not.toBeNull();
  });
});

describe('the fake intent engine’s token use', () => {
  it('reports a fixed number of tokens for every call', async () => {
    const engine = createFakeIntentEngine();
    const decided = await engine.decide({
      text: 'freeze anna lind',
      questions: { ours: { type: 'yes_no', instructions: 'Is this about the gym?' } },
    });
    const read = await engine.read({ text: 'freeze anna lind', details: { name: 'a name' } });
    expect(decided).toMatchObject({ ok: true, tokens: FAKE_DECIDE_TOKENS });
    expect(read).toMatchObject({ ok: true, tokens: FAKE_READ_TOKENS });
    expect(FAKE_DECIDE_TOKENS).toBe(200);
    expect(FAKE_READ_TOKENS).toBe(50);
  });
});
