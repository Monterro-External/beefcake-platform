/**
 * One ask of the intent box: typed text in, ranked intent cards out.
 *
 * In order (ADR-0010, ADR-0011): count the ask against the tenant's daily cap,
 * look the typed words up in the tenant's own members, and ask the decision
 * model in two steps. Step 1, choose: the on-topic check, the personal-data
 * question, the intent catalogue by name and description, and the view
 * question (the view map). When no intent card opens, the answer carries at
 * most one view link (`rankViews()`). Step 2, fill: the
 * field questions of the intent cards shown, at most three. The fields of the
 * cards shown on the last pause go in the same request as step 1, so while the
 * cards stay the same a pause is one request. Only a new winner waits for step
 * 1 before its fields are asked: its intent card is handed to `onOpen` on step
 * 1's answer, with skeleton fields, and the answer the ask returns fills it. A
 * new winner with no field questions (Find a member) makes no second request.
 * Each intent card gets a state per field and, once its required fields are
 * filled, its consequence or refusal from the intent's preview.
 *
 * Only when the first intent card has a typed-detail field (a name, an email)
 * there is a third step: the generative model copies the typed details out of
 * the text, and the decision model is asked whether the text states each value
 * read out. The cards are handed to `onOpen` before that step, so the intent
 * card opens on the decision model's answer and does not wait; a new winner's
 * fields are asked while the generative model reads. A failure of the
 * generative model only leaves the typed details empty. A failure of the
 * decision model hides the box, and is written to the tenant's errors at most
 * once every ten minutes (`engine-outage.ts`).
 *
 * The route handler next door calls this with the session's scope and role. It
 * is the seam the unit tests use, with a seeded database and the fake engine.
 * Only the vendor call is awaited; the lookups are synchronous.
 */

import * as membersRepo from '@/db/repositories/members';
import type { TenantScope } from '@/db/repositories/scope';
import * as subscriptionsRepo from '@/db/repositories/subscriptions';
import * as tenantsRepo from '@/db/repositories/tenants';
import type { PlainDate, Timezone } from '@/domain/dates';
import { INTENT_CATALOGUE, VIEW_MAP, type ViewPermission } from '@/domain/intent-catalogue';
import { msUntilNextLocalDay } from '@/domain/intent-limits';
import type { LookedUp } from '@/domain/intent-log';
import { PERSONAL_DATA_NOTICE } from '@/domain/intent-opt-in';
import {
  type AskAnswer,
  type CatalogueEntry,
  type DecisionAnswers,
  type FieldChoices,
  type IntentCard,
  type MemberCandidate,
  type TypedReadings,
  buildChooseQuestions,
  buildFields,
  buildFillQuestions,
  buildStatedQuestions,
  chosenSignpost,
  filledValues,
  holdsPersonalData,
  intentsFor,
  isOnTopic,
  rankIntents,
  rankViews,
  shownIntents,
  typedDetailsToRead,
  typedReadings,
  viewLink,
} from '@/domain/intents';
import type { IntentEngineFailure, Integrations } from '@/integrations';
import { PERMISSIONS, type Role } from '@/lib/session';
import { type AskCounts, countsWithinCap, processAskCounts } from './ask-cap';
import { recordEngineOutage } from './engine-outage';
import { INTENT_PREVIEWS } from './previews';

/** Longer text than this is cut: nobody types a task this long, and the vendor is paid by length. */
export const MAX_ASK_TEXT = 300;

/** Values staff set by hand, by intent id and then field id. */
export type PinnedValues = Readonly<Record<string, Readonly<Record<string, string>>>>;

export interface AskInput {
  readonly text: string;
  /** The asking user's role. An intent the role may not do gets no intent card. */
  readonly role: Role;
  /** Today where the tenant is, as the server actions see it. */
  readonly today: PlainDate;
  /**
   * The instant of the ask. The route always gives it; with it the ask counts
   * towards the tenant's daily cap for `today`. A test that is not about the
   * cap leaves it out and is not counted.
   */
  readonly now?: Date;
  /** Where the tenant is: a capped answer then says how long until its next local day. */
  readonly timezone?: Timezone;
  readonly pinned?: PinnedValues;
  /** Intent ids whose intent cards are on screen now: those stay down to the stay threshold. */
  readonly shown?: readonly string[];
  /**
   * What the decision model chooses among. The whole intent catalogue when
   * left out; a measurement passes it without Something else to compare.
   */
  readonly catalogue?: readonly CatalogueEntry[];
  /** The request's abort signal, passed on to the vendor. */
  readonly signal?: AbortSignal;
  /**
   * Called with each answer to show meanwhile, oldest first: the intent cards
   * on step 1's answer when a new winner's fields or typed details are still to
   * be asked, and then a new winner's fields while typed details are read. The
   * intent card opens on the first, and the answer the ask returns replaces
   * them. Not called when the cards shown stay the same and nothing is read.
   */
  readonly onOpen?: (answer: AskAnswer) => void;
  /** Told who the typed words found, for masking the log of the ask (`_intent/log.ts`). */
  readonly onLookup?: (lookedUp: LookedUp) => void;
}

/** `aborted` when a newer ask replaced this one: not an answer, and not a failure. */
export type AskOutcome = AskAnswer | { readonly aborted: true };

const NO_CARDS: AskAnswer = { available: true, cards: [] };

export async function askIntents(
  scope: TenantScope,
  input: AskInput,
  integrations: Pick<Integrations, 'intent'>,
  counts: AskCounts = processAskCounts(),
): Promise<AskOutcome> {
  const settings = tenantsRepo.getSettings(scope);
  // Off until the owner turns it on: nothing is looked up and nothing is asked.
  if (!settings.flags.intent_box) return { available: false };

  const text = input.text.trim().slice(0, MAX_ASK_TEXT);
  const intents = intentsFor(input.role);
  if (text === '' || intents.length === 0) return NO_CARDS;
  // Above the daily cap the box hides until midnight where the tenant is; the vendor is not called.
  if (input.now !== undefined && !countsWithinCap(scope, input.today, input.now, counts)) {
    return input.timezone === undefined
      ? { available: false }
      : { available: false, reaskInMs: msUntilNextLocalDay(input.now, input.timezone) };
  }

  const lookup = membersRepo.lookUpMembers(scope, text);
  input.onLookup?.({ names: lookup.candidates.map((candidate) => candidate.name), words: lookup.search.split(' ') });
  const choices = tenantChoices(scope);
  // Step 1, with step 2 for the intent cards already shown. The model chooses among the whole
  // catalogue: every intent, so a task this role may not do is read as that task and gets no intent
  // card, and the signposts and Something else, so a task the box has no intent card for is not read
  // as the nearest intent (ADR-0011).
  const fillWithChoice = shownIntents(intents, input.shown ?? []);
  const chosen = await integrations.intent.decide(
    {
      text,
      questions: {
        ...buildChooseQuestions(input.catalogue ?? INTENT_CATALOGUE, VIEW_MAP),
        ...buildFillQuestions(fillWithChoice, lookup.candidates, choices),
      },
    },
    input.signal,
  );
  if (!chosen.ok) return engineFailed(scope, chosen, input.now);

  const tenant = tenantsRepo.requireTenant(scope);
  const ranked = rankIntents(intents, chosen.answers, input.shown);
  // No intent card opens: at most one view link, to a winning signpost's view or the view
  // question's top view, if the role may open it (BCPLA-112).
  if (ranked.length === 0) {
    const signpost = chosenSignpost(chosen.answers);
    const view = rankViews(intents, chosen.answers, mayOpenAs(input.role), input.shown);
    return {
      available: true,
      cards: [],
      ...(signpost === null ? {} : { signpost }),
      ...(view === null ? {} : { view: viewLink(view, lookup.search) }),
      // On-topic and nothing opened: a page opened by hand next is a missed ask (BCPLA-117).
      ...(isOnTopic(chosen.answers) ? { onTopic: true as const } : {}),
    };
  }
  const personalDataNotice = holdsPersonalData(chosen.answers) ? PERSONAL_DATA_NOTICE : null;
  type Ranked = (typeof ranked)[number];
  /** One intent card. The typed details, as far as they are read, belong to the first card. */
  const cardWith =
    (answers: DecisionAnswers, typed: TypedReadings) =>
    ({ intent, probability }: Ranked, index: number): IntentCard => {
      const pinned = input.pinned?.[intent.id] ?? {};
      const fields = buildFields(intent, answers, {
        today: input.today,
        text,
        candidates: lookup.candidates,
        tooManyMembers: lookup.candidates.length === 0 && lookup.total > 0 ? lookup.total : null,
        pinned,
        pinnedMembers: pinnedMembers(scope, intent.fields, pinned),
        choices,
        typed: index === 0 ? typed : {},
      });
      const values = filledValues(fields);
      const preview =
        values === null
          ? null
          : INTENT_PREVIEWS[intent.id](
              {
                scope,
                settings,
                today: input.today,
                locale: tenant.locale,
                tenantName: tenant.name,
                search: lookup.search,
              },
              values,
            );
      const carriesOut = preview?.ok === true && 'confirm' in preview ? preview : null;
      return {
        intentId: intent.id,
        name: intent.name,
        area: intent.area,
        kind: intent.kind,
        probability,
        fields,
        consequence: carriesOut?.consequence ?? null,
        comparison: carriesOut?.comparison ?? null,
        refusal: preview?.ok === false ? preview.refusal : null,
        confirm: carriesOut?.confirm ?? null,
        answer: preview?.ok === true && 'answer' in preview ? preview.answer : null,
        personalDataNotice,
      };
    };

  // Step 2 for a new winner: its fields were not asked with step 1. A winner with no field
  // questions (Find a member) has nothing to ask, so it costs no second request.
  const toFill = ranked.map(({ intent }) => intent).filter((intent) => !fillWithChoice.includes(intent));
  const fillQuestions = toFill.length === 0 ? {} : buildFillQuestions(toFill, lookup.candidates, choices);
  const fills = Object.keys(fillQuestions).length > 0;
  // Step 3, for the first intent card only, and only for details staff have not typed in by hand.
  const [first] = ranked;
  const details = first === undefined ? {} : typedDetailsToRead(first.intent, input.pinned?.[first.intent.id]);
  const reads = first !== undefined && Object.keys(details).length > 0;
  if (!fills && !reads) return { available: true, cards: ranked.map(cardWith(chosen.answers, {})) };

  // The intent card opens on step 1's answer: a new winner's fields as skeletons, the rest as answered.
  input.onOpen?.({ available: true, cards: ranked.map(cardWith(chosen.answers, {})) });

  // Both go out at once: a new winner's fields do not wait for the typed details, nor they for its fields.
  const filling = fills ? integrations.intent.decide({ text, questions: fillQuestions }, input.signal) : null;
  const reading = first !== undefined && reads ? integrations.intent.read({ text, details }, input.signal) : null;
  const filled = filling === null ? null : await filling;
  if (filled !== null && !filled.ok) return engineFailed(scope, filled, input.now);
  const answers: DecisionAnswers = filled === null ? chosen.answers : { ...chosen.answers, ...filled.answers };
  const unread: AskAnswer = { available: true, cards: ranked.map(cardWith(answers, {})) };

  if (first === undefined || reading === null) return unread;
  // A new winner's fields are in and the typed details are still read: the card shows its fields meanwhile.
  if (filled !== null) input.onOpen?.(unread);
  const read = await reading;
  if (!read.ok) return read.reason === 'aborted' ? { aborted: true } : unread;
  const questions = buildStatedQuestions(first.intent, read.values);
  if (Object.keys(questions).length === 0) return unread;

  // A value nobody checked is not shown: the typed details stay empty for staff to fill in.
  const check = await integrations.intent.decide({ text, questions }, input.signal);
  if (!check.ok) return check.reason === 'aborted' ? { aborted: true } : unread;
  return {
    available: true,
    cards: ranked.map(cardWith(answers, typedReadings(first.intent, read.values, check.answers))),
  };
}

/**
 * The decision model gave no answer. Replaced by a newer ask, that is not an
 * answer; otherwise the box hides for everyone at the tenant, and support gets
 * a row on the Errors card.
 */
function engineFailed(scope: TenantScope, failure: IntentEngineFailure, now: Date | undefined): AskOutcome {
  if (failure.reason === 'aborted') return { aborted: true };
  if (now !== undefined) recordEngineOutage(scope, failure, now);
  return { available: false };
}

/** Whether a role may open a page that checks this permission, as the nav decides. */
export function mayOpenAs(role: Role): (permission: ViewPermission) => boolean {
  return (permission) => (PERMISSIONS[permission] as readonly Role[]).includes(role);
}

/** The tenant's sites and active plans: the allowed values of those fields on every ask. */
export function tenantChoices(scope: TenantScope): FieldChoices {
  return {
    sites: tenantsRepo.listSites(scope).map((site) => ({
      value: site.id,
      label: site.name,
      criteria: `The text names the site ${site.name}.`,
    })),
    plans: subscriptionsRepo.listPlans(scope, { activeOnly: true }).map((plan) => ({
      value: plan.id,
      label: plan.name,
      criteria: `The text names the plan ${plan.name}.`,
    })),
  };
}

/** The members behind hand-picked member values, read through the tenant's own scope. */
export function pinnedMembers(
  scope: TenantScope,
  fields: readonly { readonly id: string; readonly kind: string }[],
  pinned: Readonly<Record<string, string>>,
): MemberCandidate[] {
  return fields
    .filter((field) => field.kind === 'member')
    .map((field) => pinned[field.id])
    .filter((memberId) => memberId !== undefined)
    .map((memberId) => membersRepo.memberCandidate(scope, memberId))
    .filter((member) => member !== null);
}
