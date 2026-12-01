/**
 * How an intent card draws a field the intent engine is not sure of, whatever
 * the field's kind (docs/domain-glossary.md "Field state").
 *
 *  - candidates: the two or three values that compete, one chip each. Choosing
 *    one fills the field.
 *  - suggested: the one likely value on a tint, with Accept. It is not the
 *    field's value until staff accept it or change it; Confirm waits.
 *
 * Both hand the chosen value to `onPick`, which pins it like any other value
 * set by hand. A filled field and a skeleton are the field's control alone.
 */

import type { ReactNode } from 'react';
import { Button, Chip } from '@/components/ui';
import type { FieldSetBy } from '@/domain/intent-usage';
import type { CardField } from '@/domain/intents';

export function FieldStateFrame({
  field,
  disabled,
  onPick,
  children,
}: {
  field: CardField;
  disabled: boolean;
  /** Called with the value of the chip chosen or the suggestion accepted, and which of the two it was. */
  onPick: (value: string, by: Extract<FieldSetBy, 'accepted' | 'chip'>) => void;
  /** The field's own control, as its kind always draws it. */
  children?: ReactNode;
}) {
  const [first] = field.candidates;

  if (field.state === 'suggested' && first !== undefined) {
    return (
      <div className="flex items-end gap-2 rounded border border-accent-line bg-accent-soft px-2 py-1.5">
        <div className="min-w-0 flex-1">{children}</div>
        <Button aria-label={`Accept ${first.label}`} disabled={disabled} onClick={() => onPick(first.value, 'accepted')}>
          Accept
        </Button>
      </div>
    );
  }

  if (field.state === 'candidates' && first !== undefined) {
    return (
      <div className="space-y-1.5">
        {children}
        <div className="flex flex-wrap gap-1.5">
          {field.candidates.map((option) => (
            <Chip key={option.value} disabled={disabled} onClick={() => onPick(option.value, 'chip')}>
              {option.label}
              {option.detail !== null && <span className="ml-1.5 font-normal text-ink-muted">{option.detail}</span>}
            </Chip>
          ))}
        </div>
      </div>
    );
  }

  return <>{children}</>;
}

/**
 * A field's label over something that is not a form control: chips to choose
 * from, or a suggested member. Looks like `Field`, without being a `<label>`,
 * which would hand a click on the label to the first chip.
 */
export function FieldCaption({ label, children }: { label: string; children?: ReactNode }) {
  return (
    <div>
      <span className="block text-xs font-medium uppercase tracking-wide text-ink-muted">{label}</span>
      {children}
    </div>
  );
}
