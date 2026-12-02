'use client';

/**
 * One intent card, generated from what the ask returned: the area as its
 * title, the intent's name, a control per field, the consequence, and Confirm.
 *
 * Nothing here is drawn per intent. A field's kind picks its control (member:
 * the looked-up member; choice: a select; number, date and typed text: inputs;
 * on/off: a select with Yes and No) and its state says how sure the intent
 * engine is. Fields the description puts behind More show when staff ask. A value staff set by hand is
 * pinned: the box keeps it and sends it with every later ask.
 *
 * Confirm calls the intent's own server action (`confirm.ts`) and shows what it
 * answered, as the page does, with a link to what it made when it made something.
 *
 * At its foot, until it is confirmed, the quiet "Wrong?" (`wrong.tsx`, BCPLA-116),
 * disabled while Confirm is on its way.
 */

import { type ReactNode, useState, useTransition } from 'react';
import { Button, Callout, Card, Field, Input, LinkButton, Select, Skeleton } from '@/components/ui';
import type { FieldSetBy } from '@/domain/intent-usage';
import type { CardField, IntentCard, IntentId } from '@/domain/intents';
import { cn } from '@/lib/cn';
import { AnswerView } from './answer';
import { type ConfirmFunction, type ConfirmResult, INTENT_CONFIRMS } from './confirm';
import { FieldCaption, FieldStateFrame } from './field-states';
import { WrongButton } from './wrong';

export function IntentCardView({
  card,
  edits,
  result,
  settled,
  waiting,
  onEdit,
  onResult,
  onLeave,
  onReport,
}: {
  card: IntentCard;
  /** Values staff set by hand on this intent card, as typed, by field id. */
  edits: Readonly<Record<string, string>>;
  /** What the server action answered, once Confirm has run. */
  result: ConfirmResult | null;
  /** Confirmed and done: the intent card shows its result and takes no more input. */
  settled: boolean;
  /**
   * The text or a field changed and the answer for it is not in yet: the card
   * still holds the values it replaces, so Confirm waits for it.
   */
  waiting: boolean;
  /** A value set on a field, and how: by hand in its control, by Accept or by a chip. */
  onEdit: (fieldId: string, value: string, by: FieldSetBy) => void;
  onResult: (result: ConfirmResult) => void;
  /** Staff followed a link in the intent card's answer to another page. */
  onLeave: () => void;
  /** Staff pressed Wrong? on the intent card. */
  onReport: () => void;
}) {
  const [pending, startTransition] = useTransition();
  const [moreAsked, setMoreAsked] = useState(false);
  const headingId = `intent-${card.intentId}`;
  const moreId = `${headingId}-more`;
  const behindMore = card.fields.filter((field) => field.more === true);
  // A typed detail read into a field behind More is never used unseen.
  const moreNeeded = behindMore.some((field) => field.kind === 'text' && field.state !== 'skeleton');
  const moreOpen = moreAsked || moreNeeded;
  const row = (field: CardField) => (
    <FieldRow
      key={field.id}
      field={field}
      edit={edits[field.id]}
      disabled={settled || pending}
      onEdit={(value, by) => onEdit(field.id, value, by)}
    />
  );

  function confirm(): void {
    const args = card.confirm;
    // A know intent has no entry: its intent card has no Confirm to press.
    const run = (INTENT_CONFIRMS as Partial<Record<IntentId, ConfirmFunction>>)[card.intentId];
    if (args === null || run === undefined) return;
    startTransition(async () => {
      onResult(await run(args));
    });
  }

  return (
    <div role="group" aria-labelledby={headingId} className="transition-opacity duration-motion-base ease-out">
      <Card title={card.area} floating footer={settled ? undefined : <WrongButton onReport={onReport} disabled={pending} />}>
        <h3 id={headingId} className="mb-3 font-medium">
          {card.name}
        </h3>

        {card.personalDataNotice !== null && (
          <p role="note" className="mb-3 text-xs text-ink-muted">
            {card.personalDataNotice}
          </p>
        )}

        <div className="space-y-2">
          {card.fields.filter((field) => field.more !== true).map(row)}
        </div>

        {behindMore.length > 0 && (
          <div className="mt-2">
            {!moreNeeded && (
              <Button
                variant="ghost"
                aria-expanded={moreOpen}
                aria-controls={moreId}
                onClick={() => setMoreAsked(!moreAsked)}
              >
                {moreOpen ? 'Less' : 'More'}
              </Button>
            )}
            {moreOpen && (
              <div id={moreId} className="mt-2 space-y-2">
                {behindMore.map(row)}
              </div>
            )}
          </div>
        )}

        {card.answer !== null && <AnswerView answer={card.answer} onLeave={onLeave} />}

        {card.comparison !== null && !settled && (
          <p className="mt-3">
            <span className="block text-ink-muted">{card.comparison.label}</span>
            <span className="text-ink-muted line-through">{card.comparison.from}</span>
            <span aria-hidden="true"> → </span>
            <span className="sr-only"> changes to </span>
            <strong className="font-medium">{card.comparison.to}</strong>
          </p>
        )}

        {card.consequence !== null && !settled && <p className="mt-3">{card.consequence}</p>}

        {card.refusal !== null && !settled && (
          <div className="mt-3">
            <Callout tone="bad">{card.refusal}</Callout>
          </div>
        )}

        {result !== null && (
          <div className="mt-3">
            <Callout tone={result.ok ? 'good' : 'bad'}>{result.message}</Callout>
            {result.link !== undefined && (
              <LinkButton href={result.link.href} className="mt-2">
                {result.link.label}
              </LinkButton>
            )}
          </div>
        )}

        {card.kind !== 'know' && card.refusal === null && !settled && (
          <div className="mt-3">
            <Button variant="primary" disabled={card.confirm === null || pending || waiting} onClick={confirm}>
              Confirm
            </Button>
          </div>
        )}
      </Card>
    </div>
  );
}

/**
 * One field: the control its kind always gets, showing its field state. A new
 * field kind adds a case here. Candidates and a suggestion are drawn the same
 * way for every kind, by `FieldStateFrame` around the control: chips to choose
 * from, or the suggested value on a tint with Accept.
 */
function FieldRow({
  field,
  edit,
  disabled,
  onEdit,
}: {
  field: CardField;
  edit: string | undefined;
  disabled: boolean;
  onEdit: (value: string, by: FieldSetBy) => void;
}) {
  // A suggestion is shown in the control, on its tint, but is not the field's value yet.
  const suggested = field.state === 'suggested' ? field.candidates[0] : undefined;
  // What staff typed wins over the answer, so a control never jumps while it is edited.
  const value = edit ?? field.value ?? suggested?.value ?? '';
  const frame = (control: ReactNode) => (
    <FieldStateFrame field={field} disabled={disabled} onPick={onEdit}>
      {control}
    </FieldStateFrame>
  );

  switch (field.kind) {
    case 'member':
      if (field.state === 'candidates') return frame(<FieldCaption label={field.label} />);
      if (suggested !== undefined) {
        return frame(
          <FieldCaption label={field.label}>
            <span className="mt-1 block font-medium">{suggested.label}</span>
            {suggested.detail !== null && <span className="block text-ink-muted">{suggested.detail}</span>}
          </FieldCaption>,
        );
      }
      if (field.state !== 'filled') {
        return (
          <Field label={field.label}>
            <Skeleton>{field.hint ?? undefined}</Skeleton>
          </Field>
        );
      }
      return (
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <Field label={field.label} hint={field.detail ?? undefined}>
              <Input readOnly value={field.valueLabel ?? ''} />
            </Field>
          </div>
          {/* A member chosen by hand stays whatever is typed next, so staff need a way to let go of it. */}
          {field.pinned && !disabled && (
            <Button className="mt-5" onClick={() => onEdit('', 'hand')}>
              Change
            </Button>
          )}
        </div>
      );

    case 'choice':
      return frame(
        <Field label={field.label}>
          <Select
            className={cn('w-full', value === '' && 'text-ink-muted')}
            value={value}
            disabled={disabled}
            onChange={(event) => onEdit(event.target.value, 'hand')}
          >
            {value === '' && <option value="">Choose</option>}
            {field.options.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        </Field>,
      );

    case 'number':
      return frame(
        <Field label={field.label}>
          <span className="flex items-center gap-2">
            <Input
              type="number"
              className="w-24"
              min={field.min ?? undefined}
              max={field.max ?? undefined}
              step={1}
              value={value}
              disabled={disabled}
              onChange={(event) => onEdit(event.target.value, 'hand')}
            />
            {field.unit !== null && <span className="text-ink-muted">{field.unit}</span>}
          </span>
        </Field>,
      );

    case 'date':
      // A date read from the text is offered with Accept, or as chips, until the intent engine is sure of it.
      return frame(
        <Field label={field.label}>
          <Input type="date" value={value} disabled={disabled} onChange={(event) => onEdit(event.target.value, 'hand')} />
        </Field>,
      );

    case 'text':
      // A typed detail the intent engine is not sure of is offered with Accept, never filled in for staff.
      return frame(
        <Field label={field.label}>
          <Input
            type="text"
            autoComplete="off"
            spellCheck={false}
            value={value}
            disabled={disabled}
            onChange={(event) => onEdit(event.target.value, 'hand')}
          />
        </Field>,
      );

    case 'on_off':
      return (
        <Field label={field.label}>
          <Select
            className="w-full"
            value={value}
            disabled={disabled}
            onChange={(event) => onEdit(event.target.value, 'hand')}
          >
            {field.options.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        </Field>
      );
  }
}
