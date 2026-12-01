'use client';

/**
 * The owner's switch for the intent box.
 *
 * Not a plain "Turn on": what staff type in the intent box goes to two model
 * vendors, so turning it on first names both, where each processes it and that
 * they become sub-processors, and the owner accepts. The acceptance is recorded
 * as an event by the action. Shown to the owner only, and not to key accounts.
 */

import { useState, useTransition } from 'react';
import { switchIntentBox } from '@/app/actions/intent-box';
import type { ActionResult } from '@/app/actions/subscriptions';
import { Badge, Button, Callout } from '@/components/ui';
import type { SubProcessor } from '@/domain/intent-opt-in';

export function IntentBoxSwitch({
  enabled,
  subProcessors,
}: {
  enabled: boolean;
  subProcessors: readonly SubProcessor[];
}) {
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<ActionResult | null>(null);
  /** The owner pressed Turn on and is reading who gets the text. */
  const [reviewing, setReviewing] = useState(false);

  function run(next: boolean): void {
    startTransition(async () => {
      const answer = await switchIntentBox(next, next ? subProcessors.map((vendor) => vendor.name) : []);
      setResult(answer);
      if (answer.ok) setReviewing(false);
    });
  }

  return (
    <div className="space-y-3">
      {result !== null && <Callout tone={result.ok ? 'good' : 'bad'}>{result.message}</Callout>}

      <div className="flex items-center justify-between gap-3">
        <p>
          Staff type a task in their own words under the nav, and finish it in an intent card.
        </p>
        <div className="flex items-center gap-2">
          <Badge tone={enabled ? 'good' : 'neutral'}>{enabled ? 'On' : 'Off'}</Badge>
          {enabled ? (
            <Button disabled={pending} onClick={() => run(false)}>
              Turn off the intent box
            </Button>
          ) : (
            !reviewing && (
              <Button
                disabled={pending}
                onClick={() => {
                  setResult(null);
                  setReviewing(true);
                }}
              >
                Turn on the intent box
              </Button>
            )
          )}
        </div>
      </div>

      {reviewing && !enabled && (
        <Callout tone="warn" title="What staff type will leave Beefcake">
          <p>
            With the intent box on, the text staff type in it, which can hold a member&apos;s name or contact
            details, is sent to two vendors. Both become sub-processors of your members&apos; personal data:
          </p>
          <ul aria-label="Sub-processors" className="mt-2 list-disc pl-5">
            {subProcessors.map((vendor) => (
              <li key={vendor.name}>
                <span className="font-medium">{vendor.name}</span>, processing {vendor.located}
              </li>
            ))}
          </ul>
          <div className="mt-3 flex gap-2">
            <Button variant="primary" disabled={pending} onClick={() => run(true)}>
              Accept and turn on
            </Button>
            <Button disabled={pending} onClick={() => setReviewing(false)}>
              Cancel
            </Button>
          </div>
        </Callout>
      )}
    </div>
  );
}
