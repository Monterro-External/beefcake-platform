'use client';

/**
 * The intent box: a 48 px row under the tenant nav where staff type a task in
 * their own words, and the intent cards that open below it, over the page.
 *
 * After a 200 ms pause in typing it asks the route handler once. Only the
 * newest answer is kept: a new keystroke aborts the request it replaces. When
 * the intent engine is unavailable, or a request fails, the box hides itself
 * and says nothing; the nav works as before. Hidden, it asks again every 60
 * seconds with the text it had, and comes back with the first answer it gets.
 *
 * Before a staff user's first use the box shows the first-use notice instead:
 * what they type goes to two vendors. Nothing is asked until they acknowledge
 * it, which the ask route enforces too, and it is not shown to them again.
 *
 * Nothing is saved from here but by Confirm on an intent card. After a confirm
 * the box asks again with the same text, so the other cards reflect the change.
 *
 * While staff type, the completion (the greyed rest of the most probable
 * intent) follows the text; Tab accepts it and Enter moves to the first intent
 * card. Text typed before shows its answer at once from the box's memory, so
 * deleting runs the stages backwards. An ask with no answer after 10 seconds
 * is given up, and the box says so.
 *
 * A confirmed intent card, and intent cards that close without Confirm, are
 * each sent as a usage event (`usage-tracker.ts`), with the trace id of the ask
 * that showed them, so the outcome lands on that trace; nothing else leaves the box.
 * "Wrong?" at the foot of an intent card closes the intent cards and thanks staff
 * until they type again; it is sent as a dismissal marked reported (BCPLA-116).
 *
 * When no intent card opens, the answer may carry one view link, "Open " plus
 * a view's name (BCPLA-112). It sits where the first intent card would, Enter
 * follows it, and its Wrong? puts the outcome reported on the ask's trace with
 * no usage event. Following it records nothing. It leaves with the next
 * keystroke, and after Wrong? Enter follows nothing.
 *
 * An on-topic answer with no intent card and no view link, followed by the
 * same staff user opening a tenant page by hand within 10 seconds, is a missed
 * ask (BCPLA-117): the box sends the ask's trace id and the view id of that page
 * (`missedAsk()`), never the path, and the server marks the trace. Like every
 * usage send it is a beacon, so the navigation never waits on it.
 *
 * By screen width: from 1024 px the intent cards lie side by side. From 768 px
 * (a tablet at the desk) they stack in one column, the first open and each
 * other one a title row that opens on tap; controls are at least 44 px high and
 * a tap on the completion accepts it. Below 768 px there is no box, so nothing
 * is typed and nothing is asked.
 */

import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';
import { acknowledgeIntentNotice } from '@/app/actions/intent-box';
import { Button, Card, Completion, FOCUS_RING, FocusRing, Input, Skeleton } from '@/components/ui';
import { subProcessorsWithCountries } from '@/domain/intent-opt-in';
import { type FieldSetBy, TYPING_PAUSE_MS, fieldsCorrectedByHand } from '@/domain/intent-usage';
import type { AskAnswer, IntentCard, ViewLink } from '@/domain/intents';
import { cn } from '@/lib/cn';
import { createAnswerMemory } from './answer-memory';
import { type TracedAnswer, readAnswers } from './answer-stream';
import { confirmAnswered, type Settled, withSettled } from './settled';
import { completionFor, predictedIntent } from './completion';
import type { ConfirmResult } from './confirm';
import { IntentCardView } from './intent-card';
import { createMissedWatch } from './missed-watch';
import { enterAct, isAcceptKey, isActKey, isFocusShortcut } from './keys';
import { createUsageTracker } from './usage-tracker';
import { ViewLinkView } from './view-link';
import { ReportedThanks } from './wrong';

/** The pause in typing after which the intent engine is asked. */
const ASK_PAUSE_MS = TYPING_PAUSE_MS;
/** An ask with no answer after this long is given up, and the box says so. */
const ASK_GIVE_UP_MS = 10_000;
const ASK_PATH = '/app/intent/ask';
/** Hidden, the box asks again this often: the time the breaker stays open (ADR-0010). There is no health ping. */
const REASK_MS = 60_000;
/** What Enter moves to: the first control of the first intent card that staff can use. */
const FIRST_CONTROL =
  'input:not([disabled]):not([readonly]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), a[href]';

/**
 * A tablet at the desk is worked by touch: below 1024 px every control under the
 * box is at least 44 px high. Set on the wrappers, so it holds for whatever
 * control a field draws.
 */
const TOUCH_TARGETS = 'max-lg:[&_:is(button,input,select)]:min-h-11';

const GAVE_UP_TEXT = 'No answer after 10 seconds, so this was given up. Type it again, or use the menu above.';

type Edits = Readonly<Record<string, Readonly<Record<string, string>>>>;

/** The ask route's answer to a staff user who has not acknowledged the first-use notice. */
const NOTICE_UNACKNOWLEDGED = 409;

export function IntentBox({
  intents = [],
  noticeAcknowledged,
  userId,
}: {
  /** The intents this user's role may do, by name and area: the completion, and the waiting card's area. */
  intents?: readonly { readonly name: string; readonly area: string }[];
  /** Whether this staff user has acknowledged the first-use notice. Until then nothing is asked. */
  noticeAcknowledged: boolean;
  /** The staff user typing: only their own page opened by hand can make their ask a missed ask. */
  userId: string;
}) {
  const [text, setText] = useState('');
  /** Counts the changes to the text: each is a new task. The one at Confirm is `task` in the intent card's `onResult`. */
  const [task, setTask] = useState(0);
  /** The task now, for a Confirm whose answer arrives after the text changed. */
  const taskNow = useRef(0);
  /** This staff user has acknowledged the first-use notice. Until then nothing is asked. */
  const [acknowledged, setAcknowledged] = useState(noticeAcknowledged);
  const [noticeOpen, setNoticeOpen] = useState(false);
  const [acknowledging, startAcknowledging] = useTransition();
  const [cards, setCards] = useState<readonly IntentCard[]>([]);
  /** The trace id of the ask that answered with `cards`, sent back with the usage event for the outcome score. */
  const [traceId, setTraceId] = useState<string | undefined>(undefined);
  /** The trace id of each remembered answer, by its cards: the memory keeps cards only. */
  const [traceOf] = useState(() => new WeakMap<readonly IntentCard[], string>());
  /** The view link the answer offers when no intent card opens (BCPLA-112), or null. */
  const [view, setView] = useState<ViewLink | null>(null);
  /** The view link of each remembered answer, by its cards, as `traceOf`. */
  const [viewOf] = useState(() => new WeakMap<readonly IntentCard[], ViewLink>());
  /** Each remembered answer in full, by its cards, as `traceOf`: whether it was on-topic with nothing shown. */
  const [answerOf] = useState(() => new WeakMap<readonly IntentCard[], TracedAnswer>());
  const pathname = usePathname();
  const lastPath = useRef(pathname);
  const router = useRouter();
  /** Typed or edited, and the answer for it is not in yet. */
  const [busy, setBusy] = useState(false);
  const [hidden, setHidden] = useState(false);
  /** Bumped every 60 seconds while hidden, to ask again. */
  const [reask, setReask] = useState(0);
  /** How long a hidden box waits before it asks again: 60 seconds, or until the tenant's midnight when capped. */
  const [reaskAfter, setReaskAfter] = useState(REASK_MS);
  /** Values staff set by hand, by intent id and field id. Kept while the text grows. */
  const [edits, setEdits] = useState<Edits>({});
  /** How each of `edits` was set: by hand, by Accept or by a chip. Only by hand is a correction. */
  const [setBy, setSetBy] = useState<Readonly<Record<string, Readonly<Record<string, FieldSetBy>>>>>({});
  const [results, setResults] = useState<Readonly<Record<string, ConfirmResult>>>({});
  /** Confirmed intent cards, as they were at Confirm and in the place they had. They stay until the text changes. */
  const [settled, setSettled] = useState<Readonly<Record<string, Settled<IntentCard>>>>({});
  /** Bumped after a confirm, to ask again with the same text. */
  const [round, setRound] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const shownIds = useRef<readonly string[]>([]);
  /** The last ask got no answer in 10 seconds. Cleared by the next keystroke. */
  const [gaveUp, setGaveUp] = useState(false);
  /** Staff pressed Wrong?: the intent cards are closed and the thanks shows. Cleared by the next keystroke. */
  const [reported, setReported] = useState(false);
  const cardsRegion = useRef<HTMLDivElement>(null);
  /** Enter was pressed while an answer was pending: act on the first card when it is in. */
  const actWhenAnswered = useRef(false);
  const [memory] = useState(createAnswerMemory);
  /** Measures the task for the usage events `intent.confirmed` and `intent.dismissed`. */
  const [usage] = useState(() => createUsageTracker());
  const topIntentId = hidden || gaveUp || reported ? null : (cards[0]?.intentId ?? null);

  // Intent cards going from some to none without a Confirm is a dismissal; so is leaving with one open.
  useEffect(() => usage.shown(topIntentId, traceId), [usage, topIntentId, traceId]);
  useEffect(() => {
    const onLeave = (): void => usage.left();
    window.addEventListener('pagehide', onLeave);
    return () => {
      window.removeEventListener('pagehide', onLeave);
      onLeave();
    };
  }, [usage]);

  /** The last answer shown, until a page is opened: it may turn out a missed ask (BCPLA-117). */
  const [missed] = useState(() => createMissedWatch((viewId, trace) => usage.missed(viewId, trace)));

  // A page opened by hand: a missed ask if the last answer was on-topic and showed nothing.
  useEffect(() => {
    if (pathname === lastPath.current) return;
    lastPath.current = pathname;
    missed.opened(pathname, userId);
  }, [pathname, userId, missed]);
  /** The intent cards opened by a tap on their title row, on a screen where they stack. */
  const [opened, setOpened] = useState<readonly string[]>([]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      if (!isFocusShortcut(event)) return;
      event.preventDefault();
      input.current?.focus();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (!hidden) return;
    const timer = setTimeout(() => setReask((current) => current + 1), reaskAfter);
    return () => clearTimeout(timer);
  }, [hidden, reask, reaskAfter]);

  useEffect(() => {
    const typed = text.trim();
    if (typed === '' || !acknowledged) return;
    // Typed before: `showOrAsk` has put the remembered answer on screen already. Never the text of
    // a hidden box: an unavailable answer is not remembered, so only an ask brings the box back.
    if (memory.recall(typed, edits) !== null) return;
    const abort = new AbortController();
    const giveUp = setTimeout(() => {
      abort.abort();
      shownIds.current = [];
      setCards([]);
      setView(null);
      setBusy(false);
      setGaveUp(true);
    }, ASK_PAUSE_MS + ASK_GIVE_UP_MS);
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const response = await fetch(ASK_PATH, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ text: typed, pinned: edits, shown: shownIds.current }),
            signal: abort.signal,
          });
          if (response.status === NOTICE_UNACKNOWLEDGED) {
            // The server has no acknowledgement for this user: show the notice, ask nothing.
            clearTimeout(giveUp);
            setAcknowledged(false);
            setNoticeOpen(true);
            setBusy(false);
            return;
          }
          if (!response.ok) throw new Error(`ask failed with ${response.status}`);
          // One answer, or more for a new winner or typed details: the cards open on the
          // first and each later one replaces them. The box stays busy until the last is in.
          let last: AskAnswer | null = null;
          for await (const answer of readAnswers(response)) {
            if (abort.signal.aborted) return;
            clearTimeout(giveUp);
            if (!answer.available) {
              setReaskAfter(Math.max(REASK_MS, answer.reaskInMs ?? REASK_MS));
              setHidden(true);
              return;
            }
            last = answer;
            shownIds.current = answer.cards.map((card) => card.intentId);
            if (answer.traceId !== undefined) traceOf.set(answer.cards, answer.traceId);
            if (answer.view !== undefined) viewOf.set(answer.cards, answer.view);
            setCards(answer.cards);
            setView(answer.view ?? null);
            setTraceId(answer.traceId);
          }
          if (abort.signal.aborted) return;
          if (last === null) throw new Error('ask answered nothing');
          memory.remember(typed, edits, last.cards);
          answerOf.set(last.cards, last);
          missed.answered(last, userId);
          setBusy(false);
          // Back from hidden: a give-up while it was away is not what staff come back to.
          setGaveUp(false);
          setHidden(false);
        } catch {
          // A replaced or given-up ask is not a failure. Anything else hides the box, quietly.
          if (abort.signal.aborted) return;
          clearTimeout(giveUp);
          setReaskAfter(REASK_MS);
          setHidden(true);
        }
      })();
    }, ASK_PAUSE_MS);
    return () => {
      clearTimeout(timer);
      clearTimeout(giveUp);
      abort.abort();
    };
  }, [text, edits, round, reask, memory, acknowledged, traceOf, viewOf, answerOf, missed, userId]);

  /** Enter: the first intent card's first control, or, with no intent card, follow the view link. Nothing after Wrong?. */
  function act(): void {
    const does = enterAct({ reported, cards: cards.length + Object.keys(settled).length, view: view !== null });
    if (does === 'follow-view' && view !== null) followView(view);
    else if (does === 'first-card') focusFirstCard();
  }

  /** Open the view; the box empties, so nothing lies over the page staff asked for. Nothing is recorded. */
  function followView(link: ViewLink): void {
    router.push(link.href);
    onType('');
  }

  function focusFirstCard(): void {
    cardsRegion.current?.querySelector('[role="group"]')?.querySelector<HTMLElement>(FIRST_CONTROL)?.focus();
  }

  /** Show what this text was answered with before, at once; otherwise wait for the ask. */
  function showOrAsk(typed: string, pinned: Edits): void {
    const remembered = memory.recall(typed, pinned);
    if (remembered === null) {
      setBusy(true);
      return;
    }
    shownIds.current = remembered.map((card) => card.intentId);
    setCards(remembered);
    setView(viewOf.get(remembered) ?? null);
    setTraceId(traceOf.get(remembered));
    missed.answered(answerOf.get(remembered), userId);
    setBusy(false);
  }

  function onType(next: string): void {
    setText(next);
    taskNow.current += 1;
    setTask(taskNow.current);
    usage.typed(next);
    // New text is a new task as far as a finished one goes: its result leaves.
    setResults({});
    setSettled({});
    setGaveUp(false);
    setReported(false);
    // A view link belongs to the text it answered: it never stays over newer text, so a
    // reported one cannot come back while the next ask is on its way. Memory restores it.
    setView(null);
    actWhenAnswered.current = false;
    if (!acknowledged) {
      setNoticeOpen(true);
      return;
    }
    if (next.trim() === '') {
      // The task is dropped: the next one starts from nothing.
      memory.forget();
      shownIds.current = [];
      setCards([]);
      setView(null);
      setEdits({});
      setSetBy({});
      setOpened([]);
      setBusy(false);
    } else {
      showOrAsk(next.trim(), edits);
    }
  }

  function onEdit(intentId: string, fieldId: string, value: string, by: FieldSetBy): void {
    const next = { ...edits, [intentId]: { ...edits[intentId], [fieldId]: value } };
    setEdits(next);
    setSetBy((current) => ({ ...current, [intentId]: { ...current[intentId], [fieldId]: by } }));
    setGaveUp(false);
    showOrAsk(text.trim(), next);
  }

  function onKey(event: React.KeyboardEvent<HTMLInputElement>): void {
    if (event.nativeEvent.isComposing) return;
    if (isAcceptKey(event) && completion !== '') {
      event.preventDefault();
      onType(text + completion);
    } else if (isActKey(event)) {
      event.preventDefault();
      // Enter never acts on the answer to older text: it waits for the one for this text.
      if (busy) actWhenAnswered.current = true;
      else act();
    }
  }

  /** A tap on the completion accepts it, as Tab does, and leaves the cursor in the box. */
  function onAcceptCompletion(): void {
    onType(text + completion);
    input.current?.focus();
  }

  function onResult(card: IntentCard, at: number, result: ConfirmResult): void {
    // `task` is the task at Confirm: this function is the one the intent card held when Confirm was pressed.
    const answered = confirmAnswered({ card, at, task }, result, taskNow.current);
    if (answered !== null) {
      setResults((current) => ({ ...current, [card.intentId]: answered.result }));
      const { settled: confirmed } = answered;
      if (confirmed !== null) setSettled((current) => ({ ...current, [card.intentId]: confirmed }));
    }
    if (!result.ok) return;
    // Corrected by hand: typed or chosen in the control, not taken from Accept or a chip, and not handed back.
    const cardEdits = Object.entries(edits[card.intentId] ?? {}).map(
      ([fieldId, value]) => [fieldId, { value, by: setBy[card.intentId]?.[fieldId] ?? 'hand' }] as const,
    );
    usage.confirmed(card.intentId, fieldsCorrectedByHand(Object.fromEntries(cardEdits)), traceId);
    // What was answered before the confirm is out of date now.
    memory.forget();
    setRound((current) => current + 1);
  }

  /** Wrong? on an intent card: the cards close, and staff are thanked until they type again. */
  function onReport(card: IntentCard): void {
    usage.reported(card.intentId);
    setReported(true);
    actWhenAnswered.current = false;
    input.current?.focus();
  }

  /** Wrong? on the view link: it closes, staff are thanked, and only the ask's trace is told. */
  function onReportView(link: ViewLink): void {
    usage.reportedView(link.viewId, traceId);
    setReported(true);
    actWhenAnswered.current = false;
    input.current?.focus();
  }

  // Enter was pressed before the answer was in: act on it now that it is.
  useEffect(() => {
    if (busy || !actWhenAnswered.current) return;
    actWhenAnswered.current = false;
    act();
  });

  function onAcknowledge(): void {
    startAcknowledging(async () => {
      const result = await acknowledgeIntentNotice();
      if (!result.ok) {
        setHidden(true);
        return;
      }
      setAcknowledged(true);
      setNoticeOpen(false);
      // What was typed while the notice was up is asked now, and not before.
      if (text.trim() !== '') setBusy(true);
      input.current?.focus();
    });
  }

  if (hidden) return null;

  // A confirmed intent card keeps its place; the next answer's cards fill the others, most probable first.
  const shown = withSettled(cards, settled);
  const completion = completionFor(text, [...cards.map((card) => card.name), ...intents.map((intent) => intent.name)]);
  // The first stage of the intent card: the area of the intent the completion predicts, before the answer is in.
  const waitingArea = predictedIntent(text, intents)?.area;

  return (
    <div className="relative hidden border-b border-line bg-surface-raised md:block" aria-busy={busy}>
      <div className="mx-auto flex h-12 max-w-shell items-center gap-3 px-6">
        <FocusRing className="relative flex-1">
          <Input
            ref={input}
            type="text"
            aria-label="Intent box"
            placeholder="Type what you want to do, for example: freeze sara lind 2 months injury"
            autoComplete="off"
            spellCheck={false}
            value={text}
            onChange={(event) => onType(event.target.value)}
            onKeyDown={onKey}
            onFocus={() => {
              if (!acknowledged) setNoticeOpen(true);
            }}
          />
          <Completion typed={text} rest={completion} onAccept={onAcceptCompletion} />
        </FocusRing>
        <span className="text-xs text-ink-muted" aria-hidden="true">
          ⌘K
        </span>
      </div>

      {noticeOpen && !acknowledged && (
        <div className="absolute inset-x-0 top-full z-10">
          <div className={cn('mx-auto max-w-shell px-6 pt-2', TOUCH_TARGETS)}>
            <div role="note" aria-label="Before your first use" className="lg:w-1/2">
              <Card title="Before your first use" floating>
                <p>
                  What you type in the intent box goes to {subProcessorsWithCountries()}, which read it to work out
                  the task.
                </p>
                <p className="mt-2 text-ink-muted">Nothing is sent until you acknowledge this. You will not be asked again.</p>
                <div className="mt-3 flex gap-2">
                  <Button variant="primary" disabled={acknowledging} onClick={onAcknowledge}>
                    I understand
                  </Button>
                  <Button disabled={acknowledging} onClick={() => setNoticeOpen(false)}>
                    Not now
                  </Button>
                </div>
              </Card>
            </div>
          </div>
        </div>
      )}

      {acknowledged && (shown.length > 0 || view !== null || busy || gaveUp || reported) && (
        <div className="absolute inset-x-0 top-full z-10">
          <div className={cn('mx-auto max-w-shell px-6 pt-2', TOUCH_TARGETS)}>
            {reported ? (
              <ReportedThanks />
            ) : gaveUp ? (
              <div className="lg:w-1/2">
                <Card floating>
                  <p role="status">{GAVE_UP_TEXT}</p>
                </Card>
              </div>
            ) : shown.length === 0 && view !== null ? (
              <ViewLinkView link={view} onLeave={() => onType('')} onReport={() => onReportView(view)} />
            ) : shown.length === 0 ? (
              <div className="lg:w-1/2">
                <Card title={waitingArea} floating>
                  <div className="space-y-2">
                    <Skeleton className="w-1/3" />
                    <Skeleton />
                    <Skeleton />
                  </div>
                </Card>
              </div>
            ) : (
              <div ref={cardsRegion} role="region" aria-label="Intent cards" className="flex flex-wrap items-start gap-3">
                {shown.map((card, index) => {
                  // Where the cards stack, only the first is open until staff tap another's title row.
                  const closed = index > 0 && !opened.includes(card.intentId);
                  return (
                    <div key={card.intentId} className={cn('w-full', index === 0 ? 'lg:w-1/2' : 'lg:w-1/4')}>
                      {closed && (
                        <button
                          type="button"
                          aria-expanded={false}
                          className={cn(
                            'flex w-full items-center justify-between gap-3 rounded border border-accent-line bg-surface-raised px-4 text-left shadow-overlay lg:hidden',
                            FOCUS_RING,
                          )}
                          onClick={() => setOpened((current) => [...current, card.intentId])}
                        >
                          <span className="font-medium">{card.name}</span>
                          <span className="text-xs font-semibold uppercase tracking-wide text-ink-muted">{card.area}</span>
                        </button>
                      )}
                      <div className={cn(closed && 'max-lg:hidden')}>
                        <IntentCardView
                          card={card}
                          edits={edits[card.intentId] ?? {}}
                          result={results[card.intentId] ?? null}
                          settled={settled[card.intentId] !== undefined}
                          waiting={busy}
                          onEdit={(fieldId, value, by) => onEdit(card.intentId, fieldId, value, by)}
                          onResult={(result) => onResult(card, index, result)}
                          // A link in an answer opens another page: the box empties, so no card lies over it.
                          onLeave={() => onType('')}
                          onReport={() => onReport(card)}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
