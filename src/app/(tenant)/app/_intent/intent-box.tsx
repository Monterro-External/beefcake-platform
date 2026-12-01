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
 * Nothing is saved from here but by Confirm on an intent card. After a confirm
 * the box asks again with the same text, so the other cards reflect the change.
 */

import { useEffect, useRef, useState } from 'react';
import type { ActionResult } from '@/app/actions/subscriptions';
import { Card, FocusRing, Input, Skeleton } from '@/components/ui';
import type { AskAnswer, IntentCard } from '@/domain/intents';
import { cn } from '@/lib/cn';
import { IntentCardView } from './intent-card';
import { isFocusShortcut } from './keys';

/** The pause in typing after which the intent engine is asked. */
const ASK_PAUSE_MS = 200;
const ASK_PATH = '/app/intent/ask';
/** Hidden, the box asks again this often: the time the breaker stays open (ADR-0010). There is no health ping. */
const REASK_MS = 60_000;

type Edits = Readonly<Record<string, Readonly<Record<string, string>>>>;

export function IntentBox() {
  const [text, setText] = useState('');
  const [cards, setCards] = useState<readonly IntentCard[]>([]);
  /** Typed or edited, and the answer for it is not in yet. */
  const [busy, setBusy] = useState(false);
  const [hidden, setHidden] = useState(false);
  /** Bumped every 60 seconds while hidden, to ask again. */
  const [reask, setReask] = useState(0);
  /** Values staff set by hand, by intent id and field id. Kept while the text grows. */
  const [edits, setEdits] = useState<Edits>({});
  const [results, setResults] = useState<Readonly<Record<string, ActionResult>>>({});
  /** Confirmed intent cards, as they were at Confirm. They stay until the text changes. */
  const [settled, setSettled] = useState<Readonly<Record<string, IntentCard>>>({});
  /** Bumped after a confirm, to ask again with the same text. */
  const [round, setRound] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const shownIds = useRef<readonly string[]>([]);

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
    const timer = setTimeout(() => setReask((current) => current + 1), REASK_MS);
    return () => clearTimeout(timer);
  }, [hidden, reask]);

  useEffect(() => {
    const typed = text.trim();
    if (typed === '') return;
    const abort = new AbortController();
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const response = await fetch(ASK_PATH, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ text: typed, pinned: edits, shown: shownIds.current }),
            signal: abort.signal,
          });
          if (!response.ok) throw new Error(`ask failed with ${response.status}`);
          const answer = (await response.json()) as AskAnswer;
          if (abort.signal.aborted) return;
          if (!answer.available) {
            setHidden(true);
            return;
          }
          shownIds.current = answer.cards.map((card) => card.intentId);
          setCards(answer.cards);
          setBusy(false);
          setHidden(false);
        } catch {
          // A replaced ask is not a failure. Anything else hides the box, quietly.
          if (!abort.signal.aborted) setHidden(true);
        }
      })();
    }, ASK_PAUSE_MS);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [text, edits, round, reask]);

  function onType(next: string): void {
    setText(next);
    // New text is a new task as far as a finished one goes: its result leaves.
    setResults({});
    setSettled({});
    if (next.trim() === '') {
      shownIds.current = [];
      setCards([]);
      setEdits({});
      setBusy(false);
    } else {
      setBusy(true);
    }
  }

  function onEdit(intentId: string, fieldId: string, value: string): void {
    setEdits((current) => ({ ...current, [intentId]: { ...current[intentId], [fieldId]: value } }));
    setBusy(true);
  }

  function onResult(card: IntentCard, result: ActionResult): void {
    setResults((current) => ({ ...current, [card.intentId]: result }));
    if (!result.ok) return;
    setSettled((current) => ({ ...current, [card.intentId]: card }));
    setRound((current) => current + 1);
  }

  if (hidden) return null;

  const confirmedOnly = Object.values(settled).filter((done) => !cards.some((card) => card.intentId === done.intentId));
  const shown = [...confirmedOnly, ...cards.map((card) => settled[card.intentId] ?? card)];

  return (
    <div className="relative border-b border-line bg-surface-raised" aria-busy={busy}>
      <div className="mx-auto flex h-12 max-w-shell items-center gap-3 px-6">
        <FocusRing className="flex-1">
          <Input
            ref={input}
            type="text"
            aria-label="Intent box"
            placeholder="Type what you want to do, for example: freeze sara lind 2 months injury"
            autoComplete="off"
            spellCheck={false}
            value={text}
            onChange={(event) => onType(event.target.value)}
          />
        </FocusRing>
        <span className="text-xs text-ink-muted" aria-hidden="true">
          ⌘K
        </span>
      </div>

      {(shown.length > 0 || busy) && (
        <div className="absolute inset-x-0 top-full z-10">
          <div className="mx-auto max-w-shell px-6 pt-2">
            {shown.length === 0 ? (
              <div className="lg:w-1/2">
                <Card>
                  <div className="space-y-2">
                    <Skeleton className="w-1/3" />
                    <Skeleton />
                    <Skeleton />
                  </div>
                </Card>
              </div>
            ) : (
              <div role="region" aria-label="Intent cards" className="flex flex-wrap items-start gap-3">
                {shown.map((card, index) => (
                  <div key={card.intentId} className={cn('w-full', index === 0 ? 'lg:w-1/2' : 'lg:w-1/4')}>
                    <IntentCardView
                      card={card}
                      edits={edits[card.intentId] ?? {}}
                      result={results[card.intentId] ?? null}
                      settled={settled[card.intentId] !== undefined}
                      onEdit={(fieldId, value) => onEdit(card.intentId, fieldId, value)}
                      onResult={(result) => onResult(card, result)}
                    />
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
