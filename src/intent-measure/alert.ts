/**
 * The weekly measurement's alert (BCPLA-115, ADR-0010): whether a measurement
 * on `develop` should open or update the one issue labelled
 * `intent-measurement`, and what that issue says. Pure: the workflow's script
 * (`alert-cli.ts`) reads the result file and talks to GitHub.
 */

import type { PlainDate } from '@/domain/dates';
import type { Comparison, ModelVersions, MustPassFailure, PhraseRef } from '@/domain/intent-evals';

/** The label of the one issue a weekly measurement opens or updates. */
export const MEASUREMENT_ALERT_LABEL = 'intent-measurement';

/** What to do when the weekly measurement alerts. */
export const MEASUREMENT_ALERT_RUNBOOK = 'docs/runbooks/intent-measurement-alert.md';

/** As much of a measurement's result file as the alert reads. */
export interface AlertMeasurement {
  readonly day: PlainDate;
  readonly versions: ModelVersions;
  readonly mustPass: { readonly phrases: number; readonly failures: readonly MustPassFailure[] };
  readonly comparison: Comparison;
}

export interface AlertContext {
  /** The result file's name, as uploaded with the run. */
  readonly resultFile: string;
  /** The workflow run, linked from the issue. Null when run by hand outside Actions. */
  readonly runUrl: string | null;
}

/** A language with phrases right in every run of the last committed result and not in this one. */
export interface LanguageDrop {
  readonly lang: string;
  readonly phrases: readonly PhraseRef[];
}

export type MeasurementAlert =
  | { readonly raise: false }
  | {
      readonly raise: true;
      readonly title: string;
      readonly body: string;
      readonly failures: readonly MustPassFailure[];
      readonly drops: readonly LanguageDrop[];
    };

/** Raised when a must-pass phrase is wrong in any run or a language drops against the last committed result. */
export function measurementAlert(_measurement: AlertMeasurement, _context: AlertContext): MeasurementAlert {
  throw new Error('not implemented');
}
