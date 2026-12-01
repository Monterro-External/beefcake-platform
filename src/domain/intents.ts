/**
 * Intents: the tasks staff can ask for by typing them in the intent box
 * (docs/domain-glossary.md "Intent box", ADR-0010).
 *
 * An intent is described once: a name, a sentence saying when it applies, its
 * area, its kind, who may do it and its fields. Everything else is generated
 * from that description: the questions the decision model is asked, how its
 * answers become field states, and the intent card. Nothing here is written per
 * intent, so a new intent is a new description in `INTENTS` (plus its preview
 * and its confirm binding next to the card).
 *
 * Pure: no database, no clock, no vendor. The member candidates and today are
 * passed in.
 */

import { type PlainDate, isPlainDate } from './dates';
import { NUMERIC_SETTINGS } from './setting-change';
import { datesTyped } from './typed-dates';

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

/** The roles that work on the tenant surface. Each intent lists the ones that may do it. */
export const INTENT_ROLES = ['owner', 'site_manager', 'front_desk'] as const;
export type IntentRole = (typeof INTENT_ROLES)[number];

export const FIELD_KINDS = ['member', 'choice', 'number', 'date', 'text', 'on_off'] as const;
export type FieldKind = (typeof FIELD_KINDS)[number];

export const FIELD_STATES = ['skeleton', 'candidates', 'suggested', 'filled'] as const;
export type FieldState = (typeof FIELD_STATES)[number];

/** Constants, not tenant settings: a change is a pull request with a fresh measurement. */
export const INTENT_THRESHOLDS = {
  /** An intent card appears. */
  appear: 0.4,
  /** An intent card that is already shown stays, which is what stops flicker. */
  stay: 0.25,
  suggested: 0.5,
  filled: 0.85,
  /** An irreversible intent offered first. None yet. */
  irreversible: 0.93,
  onTopic: 0.5,
  /** "The text mentions this field." */
  mentioned: 0.5,
  /** "The text holds personal data": every intent card then carries the notice. */
  personalData: 0.5,
} as const;

export const MAX_INTENT_CARDS = 3;
/** More matching members than this and none is offered: staff type more of the name. */
export const MAX_MEMBER_CANDIDATES = 5;
/** The most values a field in the candidates state offers. */
export const MAX_FIELD_CANDIDATES = 3;

// ---------------------------------------------------------------------------
// Descriptions
// ---------------------------------------------------------------------------

/** One allowed value of a choice field, with the sentence telling the model what counts as it. */
export interface FieldOption {
  readonly value: string;
  readonly label: string;
  readonly criteria: string;
}

interface FieldBase {
  readonly id: string;
  readonly label: string;
  readonly required: boolean;
  /** Behind the intent card's More: there to change, seldom needed. */
  readonly more?: boolean;
}

/** What a tenant has that a choice field can offer as its values on every ask. */
export const CHOICE_SOURCES = ['sites', 'plans'] as const;
export type ChoiceSource = (typeof CHOICE_SOURCES)[number];
/** The tenant's own values per source, looked up for the ask. */
export type FieldChoices = Readonly<Partial<Record<ChoiceSource, readonly FieldOption[]>>>;

/** The typed details the generative model copies out of the text. */
export const TYPED_DETAILS = ['name', 'email', 'phone'] as const;
export type TypedDetail = (typeof TYPED_DETAILS)[number];

/** A member of the tenant, looked up from the typed words and offered as candidates. */
export interface MemberField extends FieldBase {
  readonly kind: 'member';
  /** The yes/no the model is asked to decide whether the text states this field at all. */
  readonly mentioned: string;
}

export interface ChoiceField extends FieldBase {
  readonly kind: 'choice';
  readonly mentioned: string;
  readonly options: readonly FieldOption[];
  /** The values are the tenant's own (its sites, its active plans) instead of `options`. */
  readonly optionsFrom?: ChoiceSource;
}

/** A whole number in a range, such as a length in months. */
export interface NumberField extends FieldBase {
  readonly kind: 'number';
  readonly mentioned: string;
  readonly min: number;
  readonly max: number;
  /** Shown after the value. Left out when the unit depends on another field. */
  readonly unit?: { readonly one: string; readonly other: string };
  /**
   * Read from the text as typed instead of being picked from min to max by the
   * decision model: for a range too wide to list, or one that depends on
   * another field. The model is only asked whether the text gives the number.
   */
  readonly asTyped?: boolean;
  /**
   * Not asked of the model: it starts at this many years before today's year,
   * as the registration form prefills a birth year, and staff change it.
   */
  readonly defaultsTo?: { readonly yearsBeforeToday: number };
}

/**
 * A calendar day. It starts at its default and staff change it. With
 * `mentioned` it is also a typed detail (AC6): a date typed in the text is read
 * as typed (`datesTyped()`), and the decision model is only asked whether the
 * text gives this day; filled at 0.85, otherwise at most a suggestion.
 */
export interface DateField extends FieldBase {
  readonly kind: 'date';
  readonly defaultsTo: 'today';
  readonly mentioned?: string;
}

/**
 * A typed detail: text no list holds, such as a name or an email address. The
 * generative model copies it out of the typed text and the decision model then
 * checks that the text states it. Never picked from options.
 */
export interface TextField extends FieldBase {
  readonly kind: 'text';
  readonly detail: TypedDetail;
  /** What the generative model is asked to copy out of the text. */
  readonly reads: string;
}

/** Yes or no. Not asked of the model: it starts at its default and staff change it. */
export interface OnOffField extends FieldBase {
  readonly kind: 'on_off';
  readonly defaultsTo: boolean;
}

export type IntentField = MemberField | ChoiceField | NumberField | DateField | TextField | OnOffField;

export interface IntentDescription {
  readonly id: string;
  /** The task, in the staff screens' words. */
  readonly name: string;
  readonly area: IntentArea;
  readonly kind: IntentKind;
  /** When this intent applies. The model reads it literally. */
  readonly when: string;
  readonly roles: readonly IntentRole[];
  /** Required fields first. */
  readonly fields: readonly IntentField[];
}

const FREEZE_SUBSCRIPTION = {
  id: 'freeze-subscription',
  name: 'Freeze a subscription',
  area: 'Members',
  kind: 'do',
  when: 'Staff want to freeze a member’s subscription: pause it for a whole number of months, for example for travel, an injury, parental leave or work.',
  roles: INTENT_ROLES,
  fields: [
    {
      id: 'member',
      label: 'Member',
      kind: 'member',
      required: true,
      mentioned: 'Does the text name the member whose subscription is to be frozen?',
    },
    {
      id: 'startsOn',
      label: 'Start date',
      kind: 'date',
      required: true,
      defaultsTo: 'today',
      mentioned: 'Does the text give the date the freeze starts?',
    },
    {
      id: 'months',
      label: 'Length',
      kind: 'number',
      required: true,
      mentioned: 'Does the text say how long the freeze is, as a number of months?',
      min: 1,
      max: 12,
      unit: { one: 'month', other: 'months' },
    },
    {
      id: 'reason',
      label: 'Reason',
      kind: 'choice',
      required: true,
      mentioned: 'Does the text say why the member wants the freeze?',
      // The same values the member page's freeze form saves.
      options: [
        { value: 'travel', label: 'Travel', criteria: 'The member is travelling or away.' },
        { value: 'injury', label: 'Injury', criteria: 'The member is injured or ill.' },
        { value: 'parental_leave', label: 'Parental leave', criteria: 'The member is pregnant or on parental leave.' },
        { value: 'work', label: 'Work', criteria: 'The member’s job keeps them away.' },
        { value: 'other', label: 'Other', criteria: 'A reason is stated and it is none of the others.' },
      ],
    },
  ],
} as const satisfies IntentDescription;

const CHANGE_SETTING = {
  id: 'change-setting',
  name: 'Change a setting',
  area: 'Settings',
  kind: 'change',
  // Worded without "freeze": the task here is the limit, not freezing somebody.
  when: 'The owner wants to change one of the gym’s numeric settings: the notice period in days, the number of payment retry attempts, the days between retries, the access grace in hours, the longest single period a subscription may be frozen in months, or the frozen months allowed per year.',
  roles: ['owner'],
  fields: [
    {
      id: 'setting',
      label: 'Setting',
      kind: 'choice',
      required: true,
      mentioned: 'Does the text name the setting to change?',
      options: NUMERIC_SETTINGS.map((setting) => ({
        value: setting.key,
        label: setting.label,
        criteria: setting.criteria,
      })),
    },
    {
      id: 'value',
      label: 'New value',
      kind: 'number',
      required: true,
      mentioned:
        'Does the text give the new value as a number, for example a number of days, hours, months or attempts?',
      // Wider than any setting's own range: the preview refuses outside that, in the Settings page's words.
      min: 0,
      max: 9999,
      asTyped: true,
    },
  ],
} as const satisfies IntentDescription;

const REGISTER_MEMBER = {
  id: 'register-member',
  name: 'Register a new member',
  area: 'Members',
  kind: 'do',
  when: 'Staff want to register a new member: sign up somebody who is joining the gym today, with their name, email address, home site and plan.',
  roles: INTENT_ROLES,
  fields: [
    {
      id: 'name',
      label: 'Name',
      kind: 'text',
      required: true,
      detail: 'name',
      reads: 'the full name of the person who is joining, exactly as written',
    },
    { id: 'email', label: 'Email', kind: 'text', required: true, detail: 'email', reads: 'an email address' },
    {
      id: 'site',
      label: 'Home site',
      kind: 'choice',
      required: true,
      mentioned: 'Does the text name the site the new member will train at?',
      options: [],
      optionsFrom: 'sites',
    },
    {
      id: 'plan',
      label: 'Plan',
      kind: 'choice',
      required: true,
      mentioned: 'Does the text name the plan the new member is joining on?',
      options: [],
      optionsFrom: 'plans',
    },
    { id: 'phone', label: 'Phone', kind: 'text', required: false, more: true, detail: 'phone', reads: 'a phone number' },
    {
      id: 'birthYear',
      label: 'Birth year',
      kind: 'number',
      required: false,
      more: true,
      mentioned: 'Does the text give the year the new member was born?',
      min: 1900,
      max: 2100,
      // The registration form's own prefill.
      defaultsTo: { yearsBeforeToday: 32 },
    },
    { id: 'issueCard', label: 'Issue an access card', kind: 'on_off', required: false, more: true, defaultsTo: true },
  ],
} as const satisfies IntentDescription;

/**
 * Find a member has no field: what it searches for is the part of the typed
 * text that points at members (`MemberLookup.search`), and its answer is the
 * Members list's own search.
 */
const FIND_MEMBER = {
  id: 'find-member',
  name: 'Find a member',
  area: 'Members',
  kind: 'know',
  when: 'Staff want to find or look up a member, or typed only a person’s name, an email, a phone number or a card id.',
  roles: INTENT_ROLES,
  fields: [],
} as const satisfies IntentDescription;

const SHOW_SUBSCRIPTION = {
  id: 'show-subscription',
  name: "Show a member's subscription",
  area: 'Members',
  kind: 'know',
  // The last sentence is there because Danish "vis mettes medlemskab" picked
  // cancelling (measured 1 December). `npm run intent:measure` measures it again.
  when: 'Staff want to see, show or look at a member’s subscription: its plan, price, binding date, access card and status. Showing or looking at a subscription is this task, not cancelling it.',
  roles: INTENT_ROLES,
  fields: [
    {
      id: 'member',
      label: 'Member',
      kind: 'member',
      required: true,
      mentioned: 'Does the text name the member whose subscription is to be shown?',
    },
  ],
} as const satisfies IntentDescription;

/**
 * End a freeze has one field: the member. The freeze it ends follows from the
 * member's freezes, the current one, else the next upcoming one
 * (`freezeToEnd()`), and the card's consequence names it.
 */
const END_FREEZE = {
  id: 'end-freeze',
  name: 'End a freeze',
  area: 'Members',
  kind: 'do',
  when: 'Staff want to end a member’s freeze early, or remove one that is booked, so the subscription runs again: unfreeze it, take it off freeze.',
  roles: INTENT_ROLES,
  fields: [
    {
      id: 'member',
      label: 'Member',
      kind: 'member',
      required: true,
      mentioned: 'Does the text name the member whose freeze is to end?',
    },
  ],
} as const satisfies IntentDescription;

/**
 * The intents the intent box offers. A new intent is added here, and the
 * compiler then asks for its preview and, unless it is a know intent, its
 * confirm binding.
 */
export const INTENTS = [
  FREEZE_SUBSCRIPTION,
  CHANGE_SETTING,
  REGISTER_MEMBER,
  FIND_MEMBER,
  SHOW_SUBSCRIPTION,
  END_FREEZE,
] as const satisfies readonly IntentDescription[];
export type IntentId = (typeof INTENTS)[number]['id'];
/** The intents with a Confirm. A know intent answers; it has nothing to carry out. */
export type ConfirmedIntentId = Exclude<(typeof INTENTS)[number], { readonly kind: 'know' }>['id'];

export function isIntentId(value: string): value is IntentId {
  return INTENTS.some((intent) => intent.id === value);
}

export function isIntentRole(value: string): value is IntentRole {
  return (INTENT_ROLES as readonly string[]).includes(value);
}

/** The intents a role may do. A task the role cannot do shows no intent card at all. */
export function intentsFor(role: string): readonly (typeof INTENTS)[number][] {
  return INTENTS.filter((intent) => (intent.roles as readonly string[]).includes(role));
}

// ---------------------------------------------------------------------------
// Lookup words
// ---------------------------------------------------------------------------

const MAX_LOOKUP_WORDS = 12;

/** A typed word that names one member outright: matched exactly on its own column, never as a name. */
const EMAIL_WORD = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_WORD = /^\+?\d{6,}$/;
const CARD_ID_WORD = /^card_[a-z0-9_]+$/;

export interface LookupIdentifiers {
  readonly emails: readonly string[];
  readonly phones: readonly string[];
  readonly cardIds: readonly string[];
}

function typedWords(text: string): string[] {
  return text
    .toLowerCase()
    .split(/\s+/)
    .map((word) => word.replace(/[.,;:!?]+$/, ''))
    .filter((word) => word.length > 0);
}

function isIdentifier(word: string): boolean {
  return EMAIL_WORD.test(word) || PHONE_WORD.test(word) || CARD_ID_WORD.test(word);
}

/**
 * The typed words that look like an email address, a phone number or a card
 * id, lower-cased. Each is matched exactly on its column and is not a name word.
 */
export function lookupIdentifiers(text: string): LookupIdentifiers {
  const words = [...new Set(typedWords(text))].slice(0, MAX_LOOKUP_WORDS);
  return {
    emails: words.filter((word) => EMAIL_WORD.test(word)),
    phones: words.filter((word) => PHONE_WORD.test(word)),
    cardIds: words.filter((word) => CARD_ID_WORD.test(word)),
  };
}

/**
 * The typed words a member is looked up by name with: every word of two
 * letters or more, lower-cased, each with the spellings it is tried as. A
 * trailing s is also tried without it, so "annas" finds Anna. No misspelling
 * tolerance.
 */
export function lookupWords(text: string): string[][] {
  const words = typedWords(text)
    .filter((word) => !isIdentifier(word))
    .flatMap((word) => word.split(/[^\p{L}]+/u))
    .filter((word) => word.length >= 2);
  const unique = [...new Set(words)].slice(0, MAX_LOOKUP_WORDS);
  return unique.map((word) => (word.length > 2 && word.endsWith('s') ? [word, word.slice(0, -1)] : [word]));
}

/** The parts of a name a word may start: split on spaces and hyphens. */
export function nameParts(name: string): string[] {
  return name
    .toLowerCase()
    .split(/[\s-]+/)
    .filter((part) => part.length > 0);
}

/** How many of the typed words start some part of this name. */
export function wordsMatching(name: string, words: readonly (readonly string[])[]): number {
  const parts = nameParts(name);
  return words.filter((spellings) => spellings.some((word) => parts.some((part) => part.startsWith(word))))
    .length;
}

// ---------------------------------------------------------------------------
// Questions for the decision model
// ---------------------------------------------------------------------------

/** What the decision model is asked: pick one of fixed options, or answer yes or no. */
export type DecisionQuestion =
  | { readonly type: 'yes_no'; readonly instructions: string }
  | {
      readonly type: 'choice';
      readonly instructions: string;
      /** Option label to the sentence that says what counts as it. */
      readonly options: Readonly<Record<string, string>>;
    };

export type DecisionAnswer =
  | { readonly type: 'yes_no'; readonly probability: number }
  | { readonly type: 'choice'; readonly probabilities: Readonly<Record<string, number>> };

export type DecisionQuestions = Readonly<Record<string, DecisionQuestion>>;
export type DecisionAnswers = Readonly<Record<string, DecisionAnswer>>;

/** The question names. Tests script the fake engine by these. */
export const INTENT_QUESTION = 'intent';
export const ON_TOPIC_QUESTION = 'on_topic';
/** Whether the typed text holds personal data, for the per-card notice (user story 33). */
export const PERSONAL_DATA_QUESTION = 'personal_data';

export function fieldQuestion(intentId: string, fieldId: string): string {
  return `${intentId}.${fieldId}`;
}

export function mentionedQuestion(intentId: string, fieldId: string): string {
  return `${fieldQuestion(intentId, fieldId)}.mentioned`;
}

/** The check on a typed detail the generative model read out: does the text state this value? */
export function statedQuestion(intentId: string, fieldId: string): string {
  return `${fieldQuestion(intentId, fieldId)}.stated`;
}

/**
 * The on-topic check. It names the settings, because "notice period 60 days"
 * read as off-topic without them (measured 1 December).
 */
const ON_TOPIC_INSTRUCTIONS =
  'Is the text asking for a task in a gym’s staff system: a member, a subscription, a freeze, a class, a booking, a payment, door access, a report, or a setting (notice period, payment retries, freeze limits, access grace)?';

const PERSONAL_DATA_INSTRUCTIONS =
  'Does the text hold personal data about a person: a name, an email address, a phone number or an access card id?';

/** What every member option is offered with: the text names this member. */
export const MEMBER_OPTION_CRITERIA = 'The text names this member.';

/**
 * A member offered to the decision model: name, home site name and the year
 * they joined, never more. The member id stays on our side.
 */
export interface MemberCandidate {
  readonly memberId: string;
  readonly name: string;
  readonly siteName: string;
  readonly joinedYear: number;
}

/** A selectable value of a field as an intent card shows it. */
export interface CardOption {
  readonly value: string;
  readonly label: string;
  /** What tells two same-named values apart: for a member, home site and year joined. */
  readonly detail: string | null;
}

function memberDetail(candidate: MemberCandidate): string {
  return `${candidate.siteName}, joined ${candidate.joinedYear}`;
}

/**
 * The option label each candidate is sent under, unique within the list, so the
 * answer maps back to exactly one member id.
 */
export function memberOptionLabels(candidates: readonly MemberCandidate[]): Map<string, MemberCandidate> {
  const labels = new Map<string, MemberCandidate>();
  for (const candidate of candidates) {
    const base = `${candidate.name}, ${memberDetail(candidate)}`;
    let label = base;
    for (let n = 2; labels.has(label); n += 1) label = `${base} (${n})`;
    labels.set(label, candidate);
  }
  return labels;
}

function numberLabel(field: NumberField, value: number): string {
  if (field.unit === undefined) return String(value);
  return `${value} ${value === 1 ? field.unit.one : field.unit.other}`;
}

/**
 * The whole numbers in the text exactly as typed, in order: "notice period 60
 * days" gives 60. A number inside a word, a date or a decimal is not one.
 */
export function numbersTyped(text: string): number[] {
  return text
    .split(/\s+/)
    .map((word) => word.replace(/[.,;:!?]+$/, ''))
    .filter((word) => /^\d{1,9}$/.test(word))
    .map(Number);
}

/** The options a field is asked with: label to criteria. Empty when there is nothing to pick from. */
function questionOptions(
  field: IntentField,
  candidates: readonly MemberCandidate[],
  choices: FieldChoices,
): Record<string, string> {
  switch (field.kind) {
    case 'member':
      return Object.fromEntries(
        [...memberOptionLabels(candidates).keys()].map((label) => [label, MEMBER_OPTION_CRITERIA]),
      );
    case 'choice':
      return Object.fromEntries(choiceOptions(field, choices).map((option) => [option.label, option.criteria]));
    case 'number': {
      const options: Record<string, string> = {};
      if (field.asTyped === true || field.defaultsTo !== undefined) return options;
      for (let value = field.min; value <= field.max; value += 1) {
        options[numberLabel(field, value)] = `The text says ${numberLabel(field, value)}.`;
      }
      return options;
    }
    case 'date':
    case 'text':
    case 'on_off':
      return {};
  }
}

/** The values a choice field allows: its own, or the tenant's when it says where they come from. */
function choiceOptions(field: ChoiceField, choices: FieldChoices): readonly FieldOption[] {
  return field.optionsFrom === undefined ? field.options : (choices[field.optionsFrom] ?? []);
}

/**
 * Every question for one pause in typing, in one request: which intent, the
 * separate on-topic check, the personal-data question, and per field of each
 * intent one choice and one "did the text mention it".
 *
 * `catalogue` is every intent the model chooses among, which may be more than
 * the `intents` an intent card can be built for: a task the role may not do
 * must be recognised as that task, or the model is left to pick the nearest
 * one the role may do and staff get a wrong intent card instead of none.
 */
export function buildQuestions(
  intents: readonly IntentDescription[],
  candidates: readonly MemberCandidate[],
  catalogue: readonly IntentDescription[] = intents,
  choices: FieldChoices = {},
): DecisionQuestions {
  const questions: Record<string, DecisionQuestion> = {
    [INTENT_QUESTION]: {
      type: 'choice',
      instructions: 'Which task is the text asking for?',
      options: Object.fromEntries(catalogue.map((intent) => [intent.name, intent.when])),
    },
    [ON_TOPIC_QUESTION]: { type: 'yes_no', instructions: ON_TOPIC_INSTRUCTIONS },
    [PERSONAL_DATA_QUESTION]: { type: 'yes_no', instructions: PERSONAL_DATA_INSTRUCTIONS },
  };
  for (const intent of intents) {
    for (const field of intent.fields) {
      // Read from the text as typed: the model is only asked whether the text gives it.
      const asTyped = field.kind === 'date' || (field.kind === 'number' && field.asTyped === true);
      if (asTyped && field.mentioned !== undefined) {
        questions[mentionedQuestion(intent.id, field.id)] = { type: 'yes_no', instructions: field.mentioned };
        continue;
      }
      // Asked of nobody (a default) or of the generative model (a typed detail), not here.
      if (field.kind === 'date' || field.kind === 'text' || field.kind === 'on_off') continue;
      const options = questionOptions(field, candidates, choices);
      if (Object.keys(options).length === 0) continue;
      questions[fieldQuestion(intent.id, field.id)] = {
        type: 'choice',
        instructions: `If the task is "${intent.name}": which ${field.label.toLowerCase()} does the text give?`,
        options,
      };
      questions[mentionedQuestion(intent.id, field.id)] = { type: 'yes_no', instructions: field.mentioned };
    }
  }
  return questions;
}

// ---------------------------------------------------------------------------
// Reading the answers
// ---------------------------------------------------------------------------

function yesProbability(answers: DecisionAnswers, name: string): number {
  const answer = answers[name];
  return answer?.type === 'yes_no' ? answer.probability : 0;
}

function choiceProbabilities(answers: DecisionAnswers, name: string): Readonly<Record<string, number>> {
  const answer = answers[name];
  return answer?.type === 'choice' ? answer.probabilities : {};
}

/** The text holds personal data, by the decision model's answer: every intent card then says so. */
export function holdsPersonalData(answers: DecisionAnswers): boolean {
  return yesProbability(answers, PERSONAL_DATA_QUESTION) >= INTENT_THRESHOLDS.personalData;
}

export interface RankedIntent<I extends IntentDescription = IntentDescription> {
  readonly intent: I;
  readonly probability: number;
}

/**
 * The intents to show an intent card for, most probable first, at most three.
 * None without a yes from the on-topic check: ranking alone always yields a
 * first intent, even for nonsense. An intent appears at `appear`; one whose
 * intent card is already shown stays down to `stay`.
 */
export function rankIntents<I extends IntentDescription>(
  intents: readonly I[],
  answers: DecisionAnswers,
  shown: readonly string[] = [],
): RankedIntent<I>[] {
  if (yesProbability(answers, ON_TOPIC_QUESTION) < INTENT_THRESHOLDS.onTopic) return [];
  const probabilities = choiceProbabilities(answers, INTENT_QUESTION);
  return intents
    .map((intent) => ({ intent, probability: probabilities[intent.name] ?? 0 }))
    .filter(
      ({ intent, probability }) =>
        probability >= (shown.includes(intent.id) ? INTENT_THRESHOLDS.stay : INTENT_THRESHOLDS.appear),
    )
    .sort((a, b) => b.probability - a.probability)
    .slice(0, MAX_INTENT_CARDS);
}

export type FieldReading =
  | { readonly state: 'skeleton' }
  | { readonly state: 'candidates'; readonly values: readonly string[] }
  | { readonly state: 'suggested' | 'filled'; readonly value: string };

/**
 * How sure the answers are of one field. Skeleton unless the text mentions the
 * field; then filled at 0.85, suggested at 0.50 when one value leads, and
 * otherwise the two or three values that compete.
 */
export function fieldState(mentioned: number, probabilities: Readonly<Record<string, number>>): FieldReading {
  if (mentioned < INTENT_THRESHOLDS.mentioned) return { state: 'skeleton' };
  const ranked = Object.entries(probabilities).sort((a, b) => b[1] - a[1]);
  const [first, second] = ranked;
  if (first === undefined) return { state: 'skeleton' };
  if (first[1] >= INTENT_THRESHOLDS.filled) return { state: 'filled', value: first[0] };
  if (first[1] >= INTENT_THRESHOLDS.suggested && (second === undefined || first[1] > second[1])) {
    return { state: 'suggested', value: first[0] };
  }
  if (second === undefined) return { state: 'skeleton' };
  return { state: 'candidates', values: ranked.slice(0, MAX_FIELD_CANDIDATES).map(([value]) => value) };
}

// ---------------------------------------------------------------------------
// Typed details
// ---------------------------------------------------------------------------

/** A typed detail as the generative model read it, with the decision model's check on it. */
export interface TypedReading {
  readonly value: string;
  /** How sure the decision model is that the text states this value. */
  readonly stated: number;
}

export type TypedReadings = Readonly<Record<string, TypedReading>>;

function textFields(intent: IntentDescription): TextField[] {
  return intent.fields.filter((field) => field.kind === 'text');
}

/**
 * What the generative model is asked to copy out of the text for this intent:
 * detail to what to read. Empty when the intent has no typed-detail field, and
 * a detail staff already set by hand is not asked for.
 */
export function typedDetailsToRead(
  intent: IntentDescription,
  pinned: Readonly<Record<string, string>> = {},
): Record<string, string> {
  return Object.fromEntries(
    textFields(intent)
      .filter((field) => (pinned[field.id] ?? '').trim() === '')
      .map((field) => [field.detail, field.reads]),
  );
}

/**
 * The second question to the decision model: one yes/no per value the
 * generative model read out, asking whether the text states it.
 */
export function buildStatedQuestions(
  intent: IntentDescription,
  values: Readonly<Record<string, string | null | undefined>>,
): DecisionQuestions {
  const questions: Record<string, DecisionQuestion> = {};
  for (const field of textFields(intent)) {
    const value = values[field.detail]?.trim() ?? '';
    if (value === '') continue;
    questions[statedQuestion(intent.id, field.id)] = {
      type: 'yes_no',
      instructions: `Does the text state this ${field.label.toLowerCase()}: "${value}"?`,
    };
  }
  return questions;
}

/** The values read out and the check on each, by field id. A value that was not checked is left out. */
export function typedReadings(
  intent: IntentDescription,
  values: Readonly<Record<string, string | null | undefined>>,
  answers: DecisionAnswers,
): TypedReadings {
  const readings: Record<string, TypedReading> = {};
  for (const field of textFields(intent)) {
    const value = values[field.detail]?.trim() ?? '';
    const answer = answers[statedQuestion(intent.id, field.id)];
    if (value === '' || answer?.type !== 'yes_no') continue;
    readings[field.id] = { value, stated: answer.probability };
  }
  return readings;
}

/**
 * Whether the value stands in the text exactly as typed: the same characters,
 * the same case, and not as part of a longer word or address. No model is
 * asked; this is what keeps a model from correcting an email into a wrong one.
 */
export function appearsAsTyped(text: string, value: string): boolean {
  if (value === '') return false;
  // A full stop or a comma may end the value; before it they would make it the tail of an address.
  const joinsBefore = /[\p{L}\p{N}@._+-]/u;
  const joinsAfter = /[\p{L}\p{N}@]/u;
  for (let at = text.indexOf(value); at !== -1; at = text.indexOf(value, at + 1)) {
    const before = text[at - 1];
    const after = text[at + value.length];
    if ((before === undefined || !joinsBefore.test(before)) && (after === undefined || !joinsAfter.test(after))) {
      return true;
    }
  }
  return false;
}

/**
 * How sure a typed detail is. Filled only when the decision model's check
 * reaches 0.85 and the value appears in the text as typed; with a check of 0.50
 * it is a suggestion, whatever the text holds; below that it is not offered.
 */
export function typedDetailState(stated: number, asTyped: boolean): 'skeleton' | 'suggested' | 'filled' {
  if (stated >= INTENT_THRESHOLDS.filled && asTyped) return 'filled';
  return stated >= INTENT_THRESHOLDS.suggested ? 'suggested' : 'skeleton';
}

// ---------------------------------------------------------------------------
// The intent card
// ---------------------------------------------------------------------------

/** One field of an intent card: its value as far as it is known, and how sure. */
export interface CardField {
  readonly id: string;
  readonly label: string;
  readonly kind: FieldKind;
  readonly required: boolean;
  readonly state: FieldState;
  /** The value Confirm would use: a member id, an option value, a number, a plain date. */
  readonly value: string | null;
  readonly valueLabel: string | null;
  readonly detail: string | null;
  /** Set by hand. No later answer from the intent engine changes it. */
  readonly pinned: boolean;
  /** The values that compete (candidates) or the one waiting to be accepted (suggested). */
  readonly candidates: readonly CardOption[];
  /** Every value staff may choose by hand. Empty for a member, a number and a date. */
  readonly options: readonly CardOption[];
  /** What a skeleton says instead of pulsing, such as "7 members match, type more of the name". */
  readonly hint: string | null;
  readonly min: number | null;
  readonly max: number | null;
  readonly unit: string | null;
  /** Behind the intent card's More. */
  readonly more?: boolean;
  /** Staff typed a value the field does not take. Confirm waits, whether the field is required or not. */
  readonly rejected?: boolean;
}

/** The most rows an answer lists. More than that is a link to the page that has them all. */
export const MAX_ANSWER_ROWS = 10;

/** A link in an intent card. It always leads somewhere: a page of the tenant surface. */
export interface AnswerLink {
  readonly label: string;
  readonly href: string;
}

export interface AnswerFigure {
  readonly label: string;
  readonly value: string;
}

export interface AnswerRow {
  readonly label: string;
  readonly detail: string | null;
  /** Where the row leads, when it leads anywhere. */
  readonly href: string | null;
}

/**
 * What a know intent card answers with: figures, or a list of at most
 * `MAX_ANSWER_ROWS` rows. Either may end in links. The intent card draws each
 * shape one way, whichever intent it came from.
 */
export type CardAnswer =
  | { readonly kind: 'figures'; readonly figures: readonly AnswerFigure[]; readonly links: readonly AnswerLink[] }
  | {
      readonly kind: 'list';
      readonly summary: string;
      readonly rows: readonly AnswerRow[];
      readonly links: readonly AnswerLink[];
    };

/** A list answer. Rows past the tenth are dropped here, so no intent can list more. */
export function listAnswer(summary: string, rows: readonly AnswerRow[], links: readonly AnswerLink[]): CardAnswer {
  return { kind: 'list', summary, rows: rows.slice(0, MAX_ANSWER_ROWS), links };
}

/** What a change intent would change: one value, as it is and as it would be. */
export interface CardComparison {
  readonly label: string;
  readonly from: string;
  readonly to: string;
}

/** The arguments the intent's server action is called with on Confirm. */
export type ConfirmArguments = Readonly<Record<string, string | number | boolean>>;

export interface IntentCard {
  readonly intentId: IntentId;
  readonly name: string;
  /** The intent card's title. */
  readonly area: IntentArea;
  readonly kind: IntentKind;
  readonly probability: number;
  readonly fields: readonly CardField[];
  /** What Confirm will do, once every required field is filled. */
  readonly consequence: string | null;
  /** The old value and the new one, for a change that has both. Drawn the same for every intent. */
  readonly comparison: CardComparison | null;
  /** Why the task cannot be done. An intent card with a refusal offers no Confirm. */
  readonly refusal: string | null;
  readonly confirm: ConfirmArguments | null;
  /** What a know intent card answers, once its required fields are filled. */
  readonly answer: CardAnswer | null;
  /** Said on the intent card when the typed text holds personal data, else null. */
  readonly personalDataNotice: string | null;
}

/** What one ask returns. Unavailable hides the intent box; it is never an error on screen. */
export type AskAnswer =
  | {
      readonly available: false;
      /** Hidden until then rather than for the usual 60 seconds: the tenant reached its daily cap (AC19). */
      readonly reaskInMs?: number;
    }
  | { readonly available: true; readonly cards: readonly IntentCard[] };

export interface FieldContext {
  readonly today: PlainDate;
  /** The typed text, for a field read from it as typed. */
  readonly text?: string;
  /** The members the lookup offered for this text, at most `MAX_MEMBER_CANDIDATES`. */
  readonly candidates: readonly MemberCandidate[];
  /** How many members matched when that was too many to offer, else null. */
  readonly tooManyMembers: number | null;
  /** Values staff set by hand on this intent card, by field id. */
  readonly pinned: Readonly<Record<string, string>>;
  /** The members behind pinned member values, looked up in the tenant's own data. */
  readonly pinnedMembers: readonly MemberCandidate[];
  /** The tenant's own values for choice fields that offer them: its sites, its active plans. */
  readonly choices?: FieldChoices;
  /** The typed details read out of the text and checked, by field id. None until they are read. */
  readonly typed?: TypedReadings;
}

function memberOption(candidate: MemberCandidate): CardOption {
  return { value: candidate.memberId, label: candidate.name, detail: memberDetail(candidate) };
}

/** The values a reading may land on: what the model was offered, mapped back to ours. */
function readableOptions(field: IntentField, context: FieldContext): Map<string, CardOption> {
  switch (field.kind) {
    case 'member':
      return new Map(
        [...memberOptionLabels(context.candidates)].map(([label, candidate]) => [label, memberOption(candidate)]),
      );
    case 'choice':
      return new Map(
        choiceOptions(field, context.choices ?? {}).map((option) => [
          option.label,
          { value: option.value, label: option.label, detail: null },
        ]),
      );
    case 'number': {
      const options = new Map<string, CardOption>();
      if (field.asTyped === true) return options;
      for (let value = field.min; value <= field.max; value += 1) {
        options.set(numberLabel(field, value), { value: String(value), label: String(value), detail: null });
      }
      return options;
    }
    case 'date':
    case 'text':
    case 'on_off':
      return new Map();
  }
}

/** A value set by hand, if it is one the field allows. Anything else is dropped. */
function pinnedOption(field: IntentField, raw: string | undefined, context: FieldContext): CardOption | null {
  if (raw === undefined) return null;
  switch (field.kind) {
    case 'member': {
      const member = [...context.pinnedMembers, ...context.candidates].find((m) => m.memberId === raw);
      return member === undefined ? null : memberOption(member);
    }
    case 'choice': {
      const option = choiceOptions(field, context.choices ?? {}).find((o) => o.value === raw);
      return option === undefined ? null : { value: option.value, label: option.label, detail: null };
    }
    case 'number': {
      const value = Number(raw);
      if (!Number.isInteger(value) || value < field.min || value > field.max) return null;
      return { value: String(value), label: String(value), detail: null };
    }
    case 'date':
      return isPlainDate(raw) ? { value: raw, label: raw, detail: null } : null;
    case 'text': {
      // As typed by hand. What the task's own rules make of it is the preview's to say.
      const typed = raw.trim();
      return typed === '' ? null : { value: typed, label: typed, detail: null };
    }
    case 'on_off':
      return ON_OFF_OPTIONS.find((option) => option.value === raw) ?? null;
  }
}

const ON_OFF_OPTIONS: readonly CardOption[] = [
  { value: 'yes', label: 'Yes', detail: null },
  { value: 'no', label: 'No', detail: null },
];

/** Whether an on/off field's value, as an intent card carries it, is on. */
export function isOn(value: string | undefined): boolean {
  return value === 'yes';
}

function fieldUnit(field: IntentField, value: string | null): string | null {
  if (field.kind !== 'number' || field.unit === undefined) return null;
  return value === '1' ? field.unit.one : field.unit.other;
}

/** One field of an intent card, from its description and the answers. */
export function buildField(
  intentId: string,
  field: IntentField,
  answers: DecisionAnswers,
  context: FieldContext,
): CardField {
  const options: readonly CardOption[] =
    field.kind === 'choice'
      ? choiceOptions(field, context.choices ?? {}).map((option) => ({
          value: option.value,
          label: option.label,
          detail: null,
        }))
      : field.kind === 'on_off'
        ? ON_OFF_OPTIONS
        : [];
  const base = {
    id: field.id,
    label: field.label,
    kind: field.kind,
    required: field.required,
    options,
    min: field.kind === 'number' ? field.min : null,
    max: field.kind === 'number' ? field.max : null,
    ...(field.more === true ? { more: true } : {}),
  };
  const settled = (option: CardOption, pinned: boolean): CardField => ({
    ...base,
    state: 'filled',
    value: option.value,
    valueLabel: option.label,
    detail: option.detail,
    pinned,
    candidates: [],
    hint: null,
    unit: fieldUnit(field, option.value),
  });
  const open = (state: FieldState, candidates: readonly CardOption[], hint: string | null): CardField => ({
    ...base,
    state,
    value: null,
    valueLabel: null,
    detail: null,
    pinned: false,
    candidates,
    hint,
    unit: fieldUnit(field, null),
  });

  const raw = context.pinned[field.id];
  // Emptying a member hands it back to the intent engine; every other control shows what staff typed.
  if (raw !== undefined && !(field.kind === 'member' && raw === '')) {
    const pinned = pinnedOption(field, raw, context);
    if (pinned !== null) return settled(pinned, true);
    // Emptied or out of range: never the value the intent engine read, which the control does not show.
    const emptied = open('skeleton', [], null);
    return raw.trim() === '' ? emptied : { ...emptied, rejected: true };
  }

  if (field.kind === 'date') {
    const typed = field.mentioned === undefined ? [] : datesTyped(context.text ?? '', context.today);
    // No date in the text: the default, as the page's own form starts.
    if (typed.length === 0) return settled({ value: context.today, label: context.today, detail: null }, false);
    const options = typed.map((date): CardOption => ({ value: date, label: date, detail: null }));
    const [only] = options;
    // Read as typed, so it appears in the text as typed: the model's check decides the rest.
    const state = typedDetailState(yesProbability(answers, mentionedQuestion(intentId, field.id)), true);
    if (state === 'skeleton' || only === undefined) return open('skeleton', [], null);
    if (options.length > 1) return open('candidates', options.slice(0, MAX_FIELD_CANDIDATES), null);
    return state === 'filled' ? settled(only, false) : open('suggested', [only], null);
  }

  if (field.kind === 'on_off') {
    return settled(ON_OFF_OPTIONS[field.defaultsTo ? 0 : 1] as CardOption, false);
  }

  if (field.kind === 'number' && field.defaultsTo !== undefined) {
    const year = String(Number(context.today.slice(0, 4)) - field.defaultsTo.yearsBeforeToday);
    return settled({ value: year, label: year, detail: null }, false);
  }

  if (field.kind === 'text') {
    const reading = context.typed?.[field.id];
    if (reading === undefined) return open('skeleton', [], null);
    const option: CardOption = { value: reading.value, label: reading.value, detail: null };
    const state = typedDetailState(reading.stated, appearsAsTyped(context.text ?? '', reading.value));
    if (state === 'skeleton') return open('skeleton', [], null);
    return state === 'filled' ? settled(option, false) : open('suggested', [option], null);
  }

  if (field.kind === 'member' && context.tooManyMembers !== null) {
    return open('skeleton', [], `${context.tooManyMembers} members match, type more of the name`);
  }

  if (field.kind === 'number' && field.asTyped === true) {
    // The value is ours to read; the model only says whether the text gives one.
    const mentioned = yesProbability(answers, mentionedQuestion(intentId, field.id));
    const typed = numbersTyped(context.text ?? '')
      .filter((value) => value >= field.min && value <= field.max)
      .map((value): CardOption => ({ value: String(value), label: String(value), detail: null }));
    const [only, ...others] = typed;
    if (mentioned < INTENT_THRESHOLDS.mentioned || only === undefined) return open('skeleton', [], null);
    if (others.length > 0) return open('candidates', typed.slice(0, MAX_FIELD_CANDIDATES), null);
    return mentioned >= INTENT_THRESHOLDS.filled ? settled(only, false) : open('suggested', [only], null);
  }

  const readable = readableOptions(field, context);
  const reading = fieldState(
    yesProbability(answers, mentionedQuestion(intentId, field.id)),
    choiceProbabilities(answers, fieldQuestion(intentId, field.id)),
  );
  const optionFor = (label: string): CardOption | undefined => readable.get(label);

  if (reading.state === 'skeleton') return open('skeleton', [], null);
  if (reading.state === 'candidates') {
    const candidates = reading.values.map(optionFor).filter((option) => option !== undefined);
    return candidates.length === 0 ? open('skeleton', [], null) : open('candidates', candidates, null);
  }
  const option = optionFor(reading.value);
  if (option === undefined) return open('skeleton', [], null);
  return reading.state === 'filled' ? settled(option, false) : open('suggested', [option], null);
}

/** The fields of an intent card, in the description's order. */
export function buildFields(
  intent: IntentDescription,
  answers: DecisionAnswers,
  context: FieldContext,
): CardField[] {
  return intent.fields.map((field) => buildField(intent.id, field, answers, context));
}

/**
 * The values Confirm would use, by field id, once every required field is
 * filled; null until then. A suggestion is not a value: Confirm never accepts
 * one on staff's behalf.
 */
export function filledValues(fields: readonly CardField[]): Record<string, string> | null {
  const values: Record<string, string> = {};
  for (const field of fields) {
    if (field.rejected === true) return null;
    if (field.state === 'filled' && field.value !== null) values[field.id] = field.value;
    else if (field.required) return null;
  }
  return values;
}
