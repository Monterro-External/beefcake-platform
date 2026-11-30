/**
 * Intents: what staff want to get done, typed in their own words (BCPRO-159).
 *
 * This is the proof of concept's half of the idea that needs no network: an
 * intent is described once (a name, a sentence saying when it applies, its area,
 * its fixed-choice fields), and every question the decision model is asked is
 * generated from those descriptions. Nothing here is written per intent.
 *
 * The model answers with a probability per option. `readAnswers()` turns those
 * into what the intent box would show: intents ranked, the area's probability as
 * the sum of its intents, and a state per field.
 */

export const INTENT_AREAS = [
  'Overview',
  'Members',
  'Classes',
  'Payments',
  'Access',
  'Reports',
  'Settings',
] as const;
export type IntentArea = (typeof INTENT_AREAS)[number];

export const INTENT_KINDS = ['do', 'know', 'change'] as const;
export type IntentKind = (typeof INTENT_KINDS)[number];

/** A field whose value is one of a fixed list, so the decision model can pick it. */
export interface IntentField {
  readonly id: string;
  readonly label: string;
  /** The yes/no the model is asked to decide whether the text states this field at all. */
  readonly mentioned: string;
  /** Allowed value to the sentence that tells the model what counts as it. */
  readonly options: Readonly<Record<string, string>>;
}

export interface IntentDescription {
  readonly id: string;
  readonly area: IntentArea;
  readonly kind: IntentKind;
  /** The job, as staff would name it. */
  readonly job: string;
  /** When this intent applies. The model reads it literally. */
  readonly applies: string;
  readonly fields: readonly IntentField[];
  /** Ids of the typed details (`TYPED_FIELDS`) this intent's card has a field for. */
  readonly typed: readonly string[];
}

/**
 * Starting values from BCPRO-159, to tune against real use. A card appears at
 * `appear` and stays until it drops under `stay`, which is what stops flicker.
 */
export const INTENT_THRESHOLDS = {
  filled: 0.85,
  suggested: 0.5,
  appear: 0.4,
  stay: 0.25,
  mentioned: 0.5,
} as const;

export const FIELD_STATES = ['skeleton', 'candidates', 'suggested', 'filled'] as const;
export type FieldState = (typeof FIELD_STATES)[number];

/**
 * The intent catalogue from BCPRO-159: everything staff can do from the nav,
 * described once each. Recognising them is all the proof of concept does; none
 * of them is carried out.
 */
export const POC_INTENTS: readonly IntentDescription[] = [
  {
    id: 'freeze',
    area: 'Members',
    kind: 'do',
    job: 'Freeze a membership',
    typed: ['name', 'date'],
    applies: 'Staff want to freeze (pause for whole months) a member’s membership.',
    fields: [
      {
        id: 'length',
        label: 'Length',
        mentioned: 'Does the text contain a length of time, such as a number of weeks or months?',
        options: {
          '1 month': 'The text says one month.',
          '2 months': 'The text says two months.',
          '3 months': 'The text says three months.',
        },
      },
      {
        id: 'reason',
        label: 'Reason',
        mentioned:
          'Does the text contain a word saying why, such as injury, illness, travel, pregnancy or another reason?',
        options: {
          Injury: 'The member is injured.',
          Illness: 'The member is ill.',
          Travel: 'The member is travelling or away.',
          'Parental leave': 'The member is on parental leave or pregnant.',
          Other: 'A reason is stated and it is none of the others.',
        },
      },
    ],
  },
  {
    id: 'end-freeze',
    area: 'Members',
    kind: 'do',
    job: 'End a freeze',
    typed: ['name'],
    applies: 'Staff want to end a freeze early so a frozen member is active again.',
    fields: [],
  },
  {
    id: 'cancel',
    area: 'Members',
    kind: 'do',
    job: 'Cancel a membership',
    typed: ['name'],
    applies: 'Staff want to cancel or end one member’s membership, or record that a member gave notice.',
    fields: [
      {
        id: 'reason',
        label: 'Reason',
        mentioned:
          'Does the text contain a word saying why the member leaves, such as moving, price or not using it?',
        options: {
          Moving: 'The member is moving away.',
          Price: 'The member finds it too expensive.',
          'Not using it': 'The member does not come to the gym.',
          Other: 'A reason is stated and it is none of the others.',
        },
      },
    ],
  },
  {
    id: 'register',
    area: 'Members',
    kind: 'do',
    job: 'Register a new member',
    typed: ['name', 'email', 'phone'],
    applies: 'Staff want to register, sign up or add a new member.',
    fields: [],
  },
  {
    id: 'find',
    area: 'Members',
    kind: 'know',
    job: 'Find a member',
    typed: ['name'],
    applies: 'Staff want to look up or find a member, or only typed a person’s name.',
    fields: [],
  },
  {
    id: 'dunning',
    area: 'Payments',
    kind: 'know',
    job: 'See who hasn’t paid',
    typed: [],
    applies: 'Staff want to know which members have failed payments, owe money or are in dunning.',
    fields: [],
  },
  {
    id: 'export',
    area: 'Reports',
    kind: 'do',
    job: 'Export a report as a file',
    typed: [],
    applies: 'Staff want to export or download a report, such as revenue or churn.',
    fields: [
      {
        id: 'report',
        label: 'Report',
        mentioned: 'Does the text name what the report is about, such as revenue, churn, payments or classes?',
        options: {
          Revenue: 'Revenue collected.',
          Churn: 'Members who left.',
          'Failed payments': 'Payments that failed.',
          Classes: 'Class fill.',
        },
      },
    ],
  },
  {
    id: 'setting',
    area: 'Settings',
    kind: 'change',
    job: 'Change a setting',
    typed: [],
    applies:
      'The text names a setting (notice period, retry attempts, frozen months per year, access grace), usually with a new value, such as "notice period 60 days".',
    fields: [
      {
        id: 'setting',
        label: 'Setting',
        mentioned: 'Does the text name a setting, such as notice period, retry attempts, frozen months or access grace?',
        options: {
          'Notice period': 'The number of days between giving notice and the membership ending.',
          'Retry attempts': 'How many times a failed payment is retried.',
          'Max frozen months per year': 'How many months a member may be frozen in a year.',
          'Access grace': 'How long a member keeps door access after a failed payment.',
        },
      },
    ],
  },
  {
    id: 'today',
    area: 'Overview',
    kind: 'know',
    job: 'Today’s status',
    typed: [],
    applies: 'Staff want an overview of how the gym is doing today or right now.',
    fields: [],
  },
  {
    id: 'membership',
    area: 'Members',
    kind: 'know',
    job: 'Show a member’s membership',
    typed: ['name'],
    applies: 'Staff want to see one member’s plan, price, binding period, card or status.',
    fields: [],
  },
  {
    id: 'change-plan',
    area: 'Members',
    kind: 'do',
    job: 'Change plan',
    typed: ['name'],
    applies: 'Staff want to move a member to another plan, upgrade or downgrade.',
    fields: [],
  },
  {
    id: 'withdraw-cancellation',
    area: 'Members',
    kind: 'do',
    job: 'Withdraw a cancellation',
    typed: ['name'],
    applies: 'Staff want to undo a cancellation because the member decided to stay.',
    fields: [],
  },
  {
    id: 'schedule',
    area: 'Classes',
    kind: 'know',
    job: 'Class schedule',
    typed: ['date'],
    applies: 'Staff want to see which classes run on a day or at a site.',
    fields: [],
  },
  {
    id: 'roster',
    area: 'Classes',
    kind: 'know',
    job: 'Who is on a class',
    typed: [],
    applies: 'Staff want to see who is booked on a class, its waitlist or how full it is.',
    fields: [],
  },
  {
    id: 'book',
    area: 'Classes',
    kind: 'do',
    job: 'Book a member on a class',
    typed: ['name', 'date'],
    applies: 'Staff want to book a member onto a class.',
    fields: [],
  },
  {
    id: 'cancel-booking',
    area: 'Classes',
    kind: 'do',
    job: 'Cancel a booking',
    typed: ['name'],
    applies: 'Staff want to cancel a member’s class booking.',
    fields: [],
  },
  {
    id: 'attendance',
    area: 'Classes',
    kind: 'do',
    job: 'Mark attendance',
    typed: ['name'],
    applies: 'Staff want to record that a member attended a class or did not show up.',
    fields: [
      {
        id: 'outcome',
        label: 'Outcome',
        mentioned: 'Does the text say whether the member attended or did not show up?',
        options: {
          Attended: 'The member was there.',
          'No-show': 'The member did not come.',
        },
      },
    ],
  },
  {
    id: 'payment-run-status',
    area: 'Payments',
    kind: 'know',
    job: 'Latest and next payment run',
    typed: [],
    applies: 'Staff want to know when payments were last run or when the next payment run is.',
    fields: [],
  },
  {
    id: 'run-payments',
    area: 'Payments',
    kind: 'do',
    job: 'Run payments now',
    typed: [],
    applies: 'Staff want to start the payment run and charge members now.',
    fields: [],
  },
  {
    id: 'can-enter',
    area: 'Access',
    kind: 'know',
    job: 'Can this member get in',
    typed: ['name'],
    applies: 'Staff want to know whether a member can open the door, or why a member was denied.',
    fields: [],
  },
  {
    id: 'door-sync',
    area: 'Access',
    kind: 'know',
    job: 'Is a door out of date',
    typed: [],
    applies: 'Staff want to know whether a door or its controller is in sync or out of date.',
    fields: [],
  },
  {
    id: 'door-events',
    area: 'Access',
    kind: 'know',
    job: 'Recent door events',
    typed: [],
    applies: 'Staff want to see recent door openings or denied entries.',
    fields: [
      {
        id: 'result',
        label: 'Result',
        mentioned: 'Does the text say whether it is about allowed or denied entries?',
        options: {
          Allowed: 'Entries that were let in.',
          Denied: 'Entries that were refused.',
        },
      },
    ],
  },
  {
    id: 'revenue',
    area: 'Reports',
    kind: 'know',
    job: 'Revenue collected',
    typed: [],
    applies: 'Staff want to see how much revenue was collected in a period, on screen.',
    fields: [],
  },
  {
    id: 'churn',
    area: 'Reports',
    kind: 'know',
    job: 'Churn, and why members leave',
    typed: [],
    applies: 'Staff want to see how many members left and why.',
    fields: [],
  },
  {
    id: 'failed-payments',
    area: 'Reports',
    kind: 'know',
    job: 'Failed payments by reason',
    typed: [],
    applies: 'Staff want a breakdown of why payments failed.',
    fields: [],
  },
  {
    id: 'class-fill',
    area: 'Reports',
    kind: 'know',
    job: 'Class fill by site',
    typed: [],
    applies: 'Staff want to see how full classes are, per site.',
    fields: [],
  },
  {
    id: 'show-setting',
    area: 'Settings',
    kind: 'know',
    job: 'Show a setting',
    typed: [],
    applies: 'Staff ask what a setting is currently set to, without giving a new value.',
    fields: [
      {
        id: 'setting',
        label: 'Setting',
        mentioned: 'Does the text name a setting, such as notice period, retry attempts, frozen months or access grace?',
        options: {
          'Notice period': 'The number of days between giving notice and the membership ending.',
          'Retry attempts': 'How many times a failed payment is retried.',
          'Max frozen months per year': 'How many months a member may be frozen in a year.',
          'Access grace': 'How long a member keeps door access after a failed payment.',
        },
      },
    ],
  },
  {
    id: 'toggle-feature',
    area: 'Settings',
    kind: 'change',
    job: 'Turn a feature on or off',
    typed: [],
    applies: 'Staff want to switch a feature on or off, such as members freezing themselves.',
    fields: [
      {
        id: 'switch',
        label: 'On or off',
        mentioned: 'Does the text say on or off, enable or disable?',
        options: {
          On: 'Turn it on or enable it.',
          Off: 'Turn it off or disable it.',
        },
      },
    ],
  },
  {
    id: 'integrations',
    area: 'Settings',
    kind: 'know',
    job: 'Integration state and notification log',
    typed: [],
    applies: 'Staff want to see whether integrations work or which notifications were sent.',
    fields: [],
  },
];

// ---------------------------------------------------------------------------
// Questions: what the decision model is asked
// ---------------------------------------------------------------------------

export interface NoulQuestion {
  readonly type: 'noul';
  readonly instructions: string;
}

export interface ChoiceQuestion {
  readonly type: 'choice';
  readonly instructions: string;
  readonly criteria: Readonly<Record<string, string>>;
}

export type IntentQuestion = NoulQuestion | ChoiceQuestion;

/** Names of the three questions that are not about a field. */
export const QUESTION_INTENT = 'intent';
export const QUESTION_OURS = 'ours';
export const QUESTION_PERSONAL_DATA = 'personal_data';

export function fieldQuestionName(intentId: string, fieldId: string): string {
  return `${intentId}.${fieldId}`;
}

export function mentionedQuestionName(intentId: string, fieldId: string): string {
  return `${intentId}.${fieldId}.mentioned`;
}

/**
 * Every question for one pause in typing, generated from the descriptions.
 *
 * "Is it any of ours at all" is its own yes/no, not one more option among the
 * intents: a none-of-the-above option works poorly. Each fixed-choice field gets
 * one choice and one "did the text mention it" yes/no, because a choice always
 * sums to 1 and would otherwise pick a reason nobody typed.
 */
export function buildQuestions(
  intents: readonly IntentDescription[],
): Readonly<Record<string, IntentQuestion>> {
  if (intents.length === 0) throw new RangeError('At least one intent is needed to ask about');

  const questions: Record<string, IntentQuestion> = {
    [QUESTION_INTENT]: {
      type: 'choice',
      instructions:
        'A staff member at a gym is typing what they want to get done. The text may be unfinished, and may be in Swedish, Norwegian, Finnish, Danish or English. Which task do they want?',
      criteria: Object.fromEntries(intents.map((intent) => [intent.id, intent.applies])),
    },
    [QUESTION_OURS]: {
      type: 'noul',
      instructions:
        'The text is typed into a command box in a gym’s management system and may be very short or unfinished. Could it be about something gym staff do there: a member or a person’s name, a membership, a freeze, a cancellation, a class, a payment, door access, a report or its export (revenue, churn), a setting, or how the gym is doing today?',
    },
    [QUESTION_PERSONAL_DATA]: {
      type: 'noul',
      instructions:
        'Does the text contain personal data about a person, such as a name, an email address or a phone number?',
    },
  };

  for (const intent of intents) {
    for (const field of intent.fields) {
      questions[fieldQuestionName(intent.id, field.id)] = {
        type: 'choice',
        instructions: `Assume the staff member wants to: ${intent.job}. Which ${field.label.toLowerCase()} does the text state?`,
        criteria: field.options,
      };
      questions[mentionedQuestionName(intent.id, field.id)] = {
        type: 'noul',
        instructions: field.mentioned,
      };
    }
  }
  return questions;
}

// ---------------------------------------------------------------------------
// Answers: what the intent box would show
// ---------------------------------------------------------------------------

export interface NoulAnswer {
  readonly type: 'noul';
  /** Probability of yes, 0 to 1. */
  readonly noul: number;
}

export interface ChoiceAnswer {
  readonly type: 'choice';
  readonly choice: string;
  readonly confidence: number;
  readonly probabilities: Readonly<Record<string, number>>;
}

export type IntentAnswer = NoulAnswer | ChoiceAnswer;

export interface Scored {
  readonly value: string;
  readonly probability: number;
}

export interface RankedIntent {
  readonly id: string;
  readonly job: string;
  readonly area: IntentArea;
  readonly kind: IntentKind;
  readonly probability: number;
  readonly typed: readonly string[];
  /** Whether a card would be offered for it at the `appear` threshold. */
  readonly shown: boolean;
}

export interface FieldReading {
  readonly intentId: string;
  readonly fieldId: string;
  readonly label: string;
  /** Probability that the text states this field at all. */
  readonly mentioned: number;
  /** Options, most probable first. */
  readonly options: readonly Scored[];
  readonly state: FieldState;
}

export interface IntentReading {
  /** Probability that the text is something the intent box handles. */
  readonly ours: number;
  readonly personalData: number;
  /** Most probable first. */
  readonly intents: readonly RankedIntent[];
  /** An area's probability is the sum of its intents'. Most probable first. */
  readonly areas: readonly Scored[];
  /** Fields of the most probable intent. */
  readonly fields: readonly FieldReading[];
}

export type ReadResult =
  | { readonly ok: true; readonly reading: IntentReading }
  | { readonly ok: false; readonly reason: string };

/**
 * What a field looks like, from how sure the model is. A field the text does not
 * mention stays a skeleton however confident the choice looks.
 */
export function fieldState(mentioned: number, options: readonly Scored[]): FieldState {
  const top = options[0];
  if (top === undefined || mentioned < INTENT_THRESHOLDS.mentioned) return 'skeleton';
  if (top.probability >= INTENT_THRESHOLDS.filled) return 'filled';
  if (top.probability >= INTENT_THRESHOLDS.suggested) return 'suggested';
  return 'candidates';
}

function byProbability(a: Scored, b: Scored): number {
  return b.probability - a.probability || a.value.localeCompare(b.value);
}

function scoredOptions(probabilities: Readonly<Record<string, number>>): Scored[] {
  return Object.entries(probabilities)
    .map(([value, probability]) => ({ value, probability }))
    .sort(byProbability);
}

export function readAnswers(
  intents: readonly IntentDescription[],
  answers: Readonly<Record<string, IntentAnswer>>,
): ReadResult {
  const intent = answers[QUESTION_INTENT];
  const ours = answers[QUESTION_OURS];
  const personalData = answers[QUESTION_PERSONAL_DATA];
  if (intent?.type !== 'choice') return { ok: false, reason: 'No choice answer for the intent.' };
  if (ours?.type !== 'noul') return { ok: false, reason: 'No yes/no answer for "is it ours".' };
  if (personalData?.type !== 'noul') {
    return { ok: false, reason: 'No yes/no answer for personal data.' };
  }

  const ranked: RankedIntent[] = intents
    .map((description) => {
      const probability = intent.probabilities[description.id] ?? 0;
      return {
        id: description.id,
        job: description.job,
        area: description.area,
        kind: description.kind,
        probability,
        typed: description.typed,
        shown: ours.noul >= INTENT_THRESHOLDS.mentioned && probability >= INTENT_THRESHOLDS.appear,
      };
    })
    .sort((a, b) => b.probability - a.probability || a.id.localeCompare(b.id));

  const perArea = new Map<string, number>();
  for (const entry of ranked) {
    perArea.set(entry.area, (perArea.get(entry.area) ?? 0) + entry.probability);
  }
  const areas = [...perArea].map(([value, probability]) => ({ value, probability })).sort(byProbability);

  const first = ranked[0];
  const description = intents.find((candidate) => candidate.id === first?.id);
  const fields: FieldReading[] = [];
  for (const field of description?.fields ?? []) {
    const choice = answers[fieldQuestionName(description?.id ?? '', field.id)];
    const mentioned = answers[mentionedQuestionName(description?.id ?? '', field.id)];
    if (choice?.type !== 'choice' || mentioned?.type !== 'noul') {
      return { ok: false, reason: `No answer for the field ${field.label}.` };
    }
    const options = scoredOptions(choice.probabilities);
    fields.push({
      intentId: description?.id ?? '',
      fieldId: field.id,
      label: field.label,
      mentioned: mentioned.noul,
      options,
      state: fieldState(mentioned.noul, options),
    });
  }

  return {
    ok: true,
    reading: { ours: ours.noul, personalData: personalData.noul, intents: ranked, areas, fields },
  };
}

// ---------------------------------------------------------------------------
// Typed details: what cannot be picked from a list
// ---------------------------------------------------------------------------

/**
 * A name, an email, a phone number, a date: a generative model reads these out
 * of the text, and the decision model then judges each one ("does the text say
 * the name is Erik Holm?"), so a typed detail gets a probability and a state
 * like every other field.
 */
export interface TypedField {
  readonly id: string;
  readonly label: string;
  /** What the generative model is told to look for. */
  readonly describes: string;
  /** The claim the decision model judges, with the value quoted in. */
  readonly claim: (value: string) => string;
}

export const TYPED_FIELDS: readonly TypedField[] = [
  {
    id: 'name',
    label: 'Name',
    describes: 'the name of the person the text is about, exactly as written',
    claim: (value) => `Does the text name a person called "${value}"?`,
  },
  {
    id: 'email',
    label: 'Email',
    describes: 'an email address',
    claim: (value) => `Does the text contain the email address "${value}"?`,
  },
  {
    id: 'phone',
    label: 'Phone',
    describes: 'a phone number',
    claim: (value) => `Does the text contain the phone number "${value}"?`,
  },
  {
    id: 'date',
    label: 'Date',
    describes: 'a date or day the text states, in the words used (for example "1 March", "tomorrow")',
    claim: (value) => `Does the text state the date or day "${value}"?`,
  },
];

export interface ChatMessage {
  readonly role: 'system' | 'user';
  readonly content: string;
}

/** The whole prompt for the generative model. It is told to copy, never to infer. */
export function buildExtractionMessages(
  text: string,
  fields: readonly TypedField[] = TYPED_FIELDS,
): readonly ChatMessage[] {
  const keys = fields.map((field) => `"${field.id}": ${field.describes}`).join('\n');
  return [
    {
      role: 'system',
      content: [
        'You read details out of one short line that a gym’s staff member typed. The line may be unfinished and may be in Swedish, Norwegian, Finnish, Danish or English.',
        'Answer with one JSON object and nothing else. Its keys are:',
        keys,
        'Copy each value from the line as written. Use null for anything the line does not state. Never guess, complete or translate a value.',
      ].join('\n'),
    },
    { role: 'user', content: text },
  ];
}

export type ExtractionResult =
  | { readonly ok: true; readonly values: Readonly<Record<string, string | null>> }
  | { readonly ok: false; readonly reason: string };

/**
 * The model's reply as values per field. Tolerates a code fence or a sentence
 * around the object, because the endpoint has no JSON mode to hold it to.
 */
export function parseExtraction(
  reply: string,
  fields: readonly TypedField[] = TYPED_FIELDS,
): ExtractionResult {
  const start = reply.indexOf('{');
  const end = reply.lastIndexOf('}');
  if (start < 0 || end <= start) return { ok: false, reason: 'The reply holds no JSON object.' };

  let parsed: unknown;
  try {
    parsed = JSON.parse(reply.slice(start, end + 1));
  } catch {
    return { ok: false, reason: 'The reply is not valid JSON.' };
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { ok: false, reason: 'The reply is not a JSON object.' };
  }

  const record = parsed as Record<string, unknown>;
  const values: Record<string, string | null> = {};
  for (const field of fields) {
    const value = record[field.id];
    values[field.id] = typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
  }
  return { ok: true, values };
}

export function typedQuestionName(fieldId: string): string {
  return `typed.${fieldId}`;
}

/** One yes/no per value that was read out. Null when there is nothing to judge. */
export function buildVerifyQuestions(
  values: Readonly<Record<string, string | null>>,
  fields: readonly TypedField[] = TYPED_FIELDS,
): Readonly<Record<string, NoulQuestion>> | null {
  const questions: Record<string, NoulQuestion> = {};
  for (const field of fields) {
    const value = values[field.id];
    if (value === null || value === undefined) continue;
    questions[typedQuestionName(field.id)] = { type: 'noul', instructions: field.claim(value) };
  }
  return Object.keys(questions).length === 0 ? null : questions;
}

export interface TypedReading {
  readonly fieldId: string;
  readonly label: string;
  readonly value: string | null;
  /** Whether the value appears in the text as typed: a check no model is needed for. */
  readonly inText: boolean;
  /** The decision model's probability that the text says this. Null when not judged. */
  readonly probability: number | null;
  readonly state: FieldState;
}

/** A typed detail's state. A value that is not in the text is never more than a suggestion. */
export function typedState(inText: boolean, probability: number | null): FieldState {
  if (probability === null) return 'skeleton';
  if (probability >= INTENT_THRESHOLDS.filled && inText) return 'filled';
  if (probability >= INTENT_THRESHOLDS.suggested) return 'suggested';
  return 'skeleton';
}

export function readTyped(
  text: string,
  values: Readonly<Record<string, string | null>>,
  answers: Readonly<Record<string, IntentAnswer>>,
  fields: readonly TypedField[] = TYPED_FIELDS,
): readonly TypedReading[] {
  const haystack = text.toLowerCase();
  return fields.map((field) => {
    const value = values[field.id] ?? null;
    const answer = answers[typedQuestionName(field.id)];
    const probability = value !== null && answer?.type === 'noul' ? answer.noul : null;
    const inText = value !== null && haystack.includes(value.toLowerCase());
    return { fieldId: field.id, label: field.label, value, inText, probability, state: typedState(inText, probability) };
  });
}
