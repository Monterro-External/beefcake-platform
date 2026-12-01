'use client';

/**
 * One intent card, generated from what the ask returned: the area as its
 * title, the intent's name, a control per field, the consequence, and Confirm.
 *
 * Nothing here is drawn per intent. A field's kind picks its control (member:
 * the looked-up member; choice: a select; number and date: inputs) and its
 * state says how sure the intent engine is. A value staff set by hand is
 * pinned: the box keeps it and sends it with every later ask.
 *
 * Confirm calls the intent's own server action (`confirm.ts`) and shows what it
 * answered, as the page does.
 */

import { type ReactNode, useTransition } from 'react';
import type { ActionResult } from '@/app/actions/subscriptions';
import { Button, Callout, Card, Field, Input, Select, Skeleton } from '@/components/ui';
import type { CardField, IntentCard, IntentId } from '@/domain/intents';
import { cn } from '@/lib/cn';
import { AnswerView } from './answer';
import { type ConfirmFunction, INTENT_CONFIRMS } from './confirm';
import { FieldCaption, FieldStateFrame } from './field-states';

export function IntentCardView({
  card,
  edits,
  result,
  settled,
  onEdit,
  onResult,
  onLeave,
}: {
  card: IntentCard;
  /** Values staff set by hand on this intent card, as typed, by field id. */
  edits: Readonly<Record<string, string>>;
  /** What the server action answered, once Confirm has run. */
  result: ActionResult | null;
  /** Confirmed and done: the intent card shows its result and takes no more input. */
  settled: boolean;
  onEdit: (fieldId: string, value: string) => void;
  onResult: (result: ActionResult) => void;
  /** Staff followed a link in the intent card's answer to another page. */
  onLeave: () => void;
}) {
  const [pending, startTransition] = useTransition();
  const headingId = `intent-${card.intentId}`;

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
      <Card title={card.area}>
        <h3 id={headingId} className="mb-3 font-medium">
          {card.name}
        </h3>

        <div className="space-y-2">
          {card.fields.map((field) => (
            <FieldRow
              key={field.id}
              field={field}
              edit={edits[field.id]}
              disabled={settled || pending}
              onEdit={(value) => onEdit(field.id, value)}
            />
          ))}
        </div>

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
          </div>
        )}

        {card.kind !== 'know' && card.refusal === null && !settled && (
          <div className="mt-3">
            <Button variant="primary" disabled={card.confirm === null || pending} onClick={confirm}>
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
  onEdit: (value: string) => void;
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
            <Button className="mt-5" onClick={() => onEdit('')}>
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
            onChange={(event) => onEdit(event.target.value)}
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
              onChange={(event) => onEdit(event.target.value)}
            />
            {field.unit !== null && <span className="text-ink-muted">{field.unit}</span>}
          </span>
        </Field>,
      );

    case 'date':
      return (
        <Field label={field.label}>
          <Input type="date" value={value} disabled={disabled} onChange={(event) => onEdit(event.target.value)} />
        </Field>
      );
  }
}
