import { describe, expect, it } from 'vitest';
import { plainDate } from '@/domain/dates';
import {
  type DecisionAnswers,
  type FieldContext,
  type MemberCandidate,
  INTENTS,
  INTENT_QUESTION,
  ON_TOPIC_QUESTION,
  buildFields,
  buildQuestions,
  fieldQuestion,
  fieldState,
  filledValues,
  intentsFor,
  lookupWords,
  mentionedQuestion,
  rankIntents,
  wordsMatching,
} from '@/domain/intents';
import { createFakeIntentEngine, parseFakeIntentScript } from '@/integrations';

const FREEZE = INTENTS[0];

const SARA: MemberCandidate = { memberId: 'mem_sara', name: 'Sara Lind', siteName: 'Solna', joinedYear: 2024 };
const SARA_Q: MemberCandidate = { memberId: 'mem_saraq', name: 'Sara Lindqvist', siteName: 'Kista', joinedYear: 2021 };

function context(over: Partial<FieldContext> = {}): FieldContext {
  return {
    today: plainDate(2026, 8, 26),
    candidates: [SARA],
    tooManyMembers: null,
    pinned: {},
    pinnedMembers: [],
    ...over,
  };
}

function answers(over: DecisionAnswers = {}): DecisionAnswers {
  return {
    [INTENT_QUESTION]: { type: 'choice', probabilities: { 'Freeze a subscription': 0.9 } },
    [ON_TOPIC_QUESTION]: { type: 'yes_no', probability: 0.9 },
    ...over,
  };
}

describe('the words a member is looked up by', () => {
  it('are the typed words of two letters or more, in lower case', () => {
    expect(lookupWords('Freeze Sara L 2 months')).toEqual([['freeze'], ['sara'], ['months', 'month']]);
  });

  it('also try a word without its trailing s, so "annas" finds Anna', () => {
    expect(lookupWords('annas')).toEqual([['annas', 'anna']]);
    expect(wordsMatching('Anna Berg', lookupWords('annas'))).toBe(1);
  });

  it('match the start of any part of a name, a hyphenated part included', () => {
    expect(wordsMatching('Sara Lind', lookupWords('lin'))).toBe(1);
    expect(wordsMatching('Anna-Karin Öberg', lookupWords('karin öb'))).toBe(2);
    expect(wordsMatching('Sara Lind', lookupWords('ara'))).toBe(0);
  });
});

describe('the questions for one pause in typing', () => {
  const questions = buildQuestions([FREEZE], [SARA, SARA_Q]);

  it('ask which intent, with each intent named and described by when it applies', () => {
    expect(questions[INTENT_QUESTION]).toMatchObject({
      type: 'choice',
      options: { 'Freeze a subscription': expect.stringContaining('freeze') },
    });
  });

  it('ask the on-topic check separately, naming the settings', () => {
    const onTopic = questions[ON_TOPIC_QUESTION];
    expect(onTopic?.type).toBe('yes_no');
    expect(onTopic?.instructions).toContain('notice period, payment retries, freeze limits, access grace');
  });

  it('ask one choice and one "did the text mention it" per field', () => {
    for (const field of ['member', 'months', 'reason']) {
      expect(questions[fieldQuestion(FREEZE.id, field)]?.type).toBe('choice');
      expect(questions[mentionedQuestion(FREEZE.id, field)]?.type).toBe('yes_no');
    }
    // The start date is not read from the text: it starts at today.
    expect(questions[fieldQuestion(FREEZE.id, 'startsOn')]).toBeUndefined();
  });

  it('send a member as name, home site and year joined, never the member id', () => {
    const member = questions[fieldQuestion(FREEZE.id, 'member')];
    if (member?.type !== 'choice') throw new Error('expected a choice');
    expect(Object.keys(member.options)).toEqual(['Sara Lind, Solna, joined 2024', 'Sara Lindqvist, Kista, joined 2021']);
    expect(JSON.stringify(questions)).not.toContain('mem_');
  });

  it('leave the member question out when the lookup offers nobody', () => {
    const none = buildQuestions([FREEZE], []);
    expect(none[fieldQuestion(FREEZE.id, 'member')]).toBeUndefined();
    expect(none[mentionedQuestion(FREEZE.id, 'member')]).toBeUndefined();
  });

  it('offer the reasons the member page saves', () => {
    const reason = questions[fieldQuestion(FREEZE.id, 'reason')];
    if (reason?.type !== 'choice') throw new Error('expected a choice');
    expect(Object.keys(reason.options)).toEqual(['Travel', 'Injury', 'Parental leave', 'Work', 'Other']);
  });
});

describe('which intent cards show', () => {
  const ranked = (intent: number, onTopic: number, shown: string[] = []) =>
    rankIntents(
      [FREEZE],
      {
        [INTENT_QUESTION]: { type: 'choice', probabilities: { 'Freeze a subscription': intent } },
        [ON_TOPIC_QUESTION]: { type: 'yes_no', probability: onTopic },
      },
      shown,
    ).map((r) => r.intent.id);

  it('appears at 0.40 when the on-topic check says yes', () => {
    expect(ranked(0.4, 0.5)).toEqual(['freeze-subscription']);
    expect(ranked(0.39, 0.9)).toEqual([]);
  });

  it('never appears without a yes from the on-topic check, however probable the intent', () => {
    expect(ranked(1, 0.49)).toEqual([]);
  });

  it('stays down to 0.25 once it is shown', () => {
    expect(ranked(0.3, 0.9, ['freeze-subscription'])).toEqual(['freeze-subscription']);
    expect(ranked(0.24, 0.9, ['freeze-subscription'])).toEqual([]);
  });
});

describe('a field state', () => {
  it('is skeleton when the text does not mention the field', () => {
    expect(fieldState(0.49, { Injury: 0.99 })).toEqual({ state: 'skeleton' });
  });

  it('is filled at 0.85', () => {
    expect(fieldState(0.9, { Injury: 0.85, Travel: 0.15 })).toEqual({ state: 'filled', value: 'Injury' });
  });

  it('is suggested from 0.50 when one value leads', () => {
    expect(fieldState(0.9, { Injury: 0.6, Travel: 0.4 })).toEqual({ state: 'suggested', value: 'Injury' });
  });

  it('is candidates when values compete, at most three of them', () => {
    expect(fieldState(0.9, { 'Anna Berg': 0.5, 'Anna Holm': 0.5 })).toEqual({
      state: 'candidates',
      values: ['Anna Berg', 'Anna Holm'],
    });
    expect(fieldState(0.9, { a: 0.3, b: 0.3, c: 0.2, d: 0.2 })).toEqual({ state: 'candidates', values: ['a', 'b', 'c'] });
  });
});

describe('the fields of the Freeze a subscription card', () => {
  const read = answers({
    [fieldQuestion(FREEZE.id, 'member')]: { type: 'choice', probabilities: { 'Sara Lind, Solna, joined 2024': 1 } },
    [mentionedQuestion(FREEZE.id, 'member')]: { type: 'yes_no', probability: 0.95 },
    [fieldQuestion(FREEZE.id, 'months')]: { type: 'choice', probabilities: { '2 months': 0.96, '3 months': 0.04 } },
    [mentionedQuestion(FREEZE.id, 'months')]: { type: 'yes_no', probability: 0.95 },
    [fieldQuestion(FREEZE.id, 'reason')]: { type: 'choice', probabilities: { Injury: 0.6, Travel: 0.4 } },
    [mentionedQuestion(FREEZE.id, 'reason')]: { type: 'yes_no', probability: 0.95 },
  });

  it('are member, start date, length and reason, from the description', () => {
    expect(buildFields(FREEZE, read, context()).map((f) => [f.label, f.kind, f.state, f.value])).toEqual([
      ['Member', 'member', 'filled', 'mem_sara'],
      ['Start date', 'date', 'filled', '2026-08-26'],
      ['Length', 'number', 'filled', '2'],
      ['Reason', 'choice', 'suggested', null],
    ]);
  });

  it('show the member by name with what tells namesakes apart', () => {
    const [member] = buildFields(FREEZE, read, context());
    expect(member).toMatchObject({ valueLabel: 'Sara Lind', detail: 'Solna, joined 2024' });
  });

  it('are not ready for Confirm while a required field is only suggested', () => {
    expect(filledValues(buildFields(FREEZE, read, context()))).toBeNull();
  });

  it('keep a value set by hand whatever the answers say, and mark it pinned', () => {
    const fields = buildFields(FREEZE, read, context({ pinned: { reason: 'work', months: '3', startsOn: '2026-09-01' } }));
    expect(filledValues(fields)).toEqual({ member: 'mem_sara', startsOn: '2026-09-01', months: '3', reason: 'work' });
    expect(fields.filter((f) => f.pinned).map((f) => f.id)).toEqual(['startsOn', 'months', 'reason']);
  });

  it('drop a hand-set value the field does not allow', () => {
    const fields = buildFields(
      FREEZE,
      read,
      context({ pinned: { reason: 'boredom', months: '2.5', startsOn: 'tomorrow', member: 'mem_other' } }),
    );
    expect(fields.map((f) => f.pinned)).toEqual([false, false, false, false]);
  });

  it('say how many members match when there are too many to offer', () => {
    const [member] = buildFields(FREEZE, answers(), context({ candidates: [], tooManyMembers: 46 }));
    expect(member).toMatchObject({ state: 'skeleton', hint: '46 members match, type more of the name' });
  });
});

describe('the roles an intent is offered to', () => {
  it('are the three tenant roles for Freeze a subscription', () => {
    for (const role of ['owner', 'site_manager', 'front_desk']) {
      expect(intentsFor(role).map((i) => i.id)).toContain('freeze-subscription');
    }
  });

  it('never include a member or Beefcake staff', () => {
    expect(intentsFor('member')).toEqual([]);
    expect(intentsFor('beefcake_admin')).toEqual([]);
  });
});

describe('the deterministic fake intent engine', () => {
  const questions = buildQuestions([FREEZE], [SARA, SARA_Q]);
  const TEXT = 'freeze sara lind 2 months injury';

  async function decide(text: string, script?: Parameters<typeof createFakeIntentEngine>[0]) {
    const outcome = await createFakeIntentEngine(script).decide({ text, questions });
    if (!outcome.ok) throw new Error(outcome.message);
    return outcome.answers;
  }

  it('gives the same answer for the same text, always', async () => {
    expect(await decide(TEXT)).toEqual(await decide(TEXT));
  });

  it('fills the member whose name parts equal the typed words over one they only start', async () => {
    const read = await decide(TEXT);
    const [member, , months, reason] = buildFields(FREEZE, read, context({ candidates: [SARA, SARA_Q] }));
    expect(member).toMatchObject({ state: 'filled', value: 'mem_sara' });
    expect(months).toMatchObject({ state: 'filled', value: '2' });
    expect(reason).toMatchObject({ state: 'filled', value: 'injury' });
  });

  it('says yes to the on-topic check for a freeze and no for a pizza order', async () => {
    expect((await decide(TEXT))[ON_TOPIC_QUESTION]).toEqual({ type: 'yes_no', probability: 0.95 });
    expect((await decide('order pizza for the office'))[ON_TOPIC_QUESTION]).toEqual({ type: 'yes_no', probability: 0.05 });
  });

  it('leaves a field the text does not mention unmentioned', async () => {
    const read = await decide('freeze sara lind');
    expect(read[mentionedQuestion(FREEZE.id, 'reason')]).toEqual({ type: 'yes_no', probability: 0.05 });
    expect(read[mentionedQuestion(FREEZE.id, 'months')]).toEqual({ type: 'yes_no', probability: 0.05 });
  });

  it('answers a scripted text as scripted, naming an option by the start of its label', async () => {
    const read = await decide('freeze sara lind 2 months knee', {
      script: {
        answers: [
          {
            text: 'Freeze sara lind 2 months knee ',
            decide: {
              [fieldQuestion(FREEZE.id, 'reason')]: { Injury: 0.6 },
              [mentionedQuestion(FREEZE.id, 'reason')]: 0.9,
              [fieldQuestion(FREEZE.id, 'member')]: { 'Sara Lindqvist': 0.97 },
            },
          },
        ],
      },
    });
    const [member, , , reason] = buildFields(FREEZE, read, context({ candidates: [SARA, SARA_Q] }));
    expect(reason).toMatchObject({ state: 'suggested', candidates: [{ value: 'injury', label: 'Injury' }] });
    expect(member).toMatchObject({ state: 'filled', value: 'mem_saraq' });
  });

  it('can be made unavailable per model', async () => {
    const engine = createFakeIntentEngine({ script: { unavailable: ['decide'] } });
    expect(await engine.decide({ text: TEXT, questions })).toMatchObject({ ok: false, reason: 'unavailable' });
    expect(await engine.read({ text: TEXT, details: { email: 'an email address' } })).toEqual({
      ok: true,
      values: { email: null },
      tokens: 50,
    });
    const readDown = createFakeIntentEngine({ script: { unavailable: ['read'] } });
    expect(await readDown.read({ text: TEXT, details: {} })).toMatchObject({ ok: false, reason: 'unavailable' });
    expect(await readDown.decide({ text: TEXT, questions })).toMatchObject({ ok: true });
  });

  it('stops at once when the ask is aborted, and says so rather than failing', async () => {
    const abort = new AbortController();
    const pending = createFakeIntentEngine({ script: { slowMs: 30_000 } }).decide({ text: TEXT, questions }, abort.signal);
    abort.abort();
    expect(await pending).toMatchObject({ ok: false, reason: 'aborted' });
  });

  it('keeps its calls in memory', async () => {
    const engine = createFakeIntentEngine();
    await engine.decide({ text: TEXT, questions });
    expect(engine.calls).toEqual([{ model: 'decide', text: TEXT, asked: questions }]);
  });

  it('reads a script from JSON and ignores anything malformed', () => {
    expect(parseFakeIntentScript('{"unavailable":["read"]}')).toEqual({ unavailable: ['read'] });
    expect(parseFakeIntentScript('{"unavailable":["everything"]}')).toBeUndefined();
    expect(parseFakeIntentScript('not json')).toBeUndefined();
    expect(parseFakeIntentScript(undefined)).toBeUndefined();
  });
});
