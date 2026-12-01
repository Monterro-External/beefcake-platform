/**
 * The weekly measurement's alert (BCPLA-115, ADR-0010): whether a measurement
 * on `develop` should open or update the one issue labelled
 * `intent-measurement`, and what that issue says. Pure: the workflow's script
 * (`alert-cli.ts`) reads the result file and talks to GitHub.
 */

import type { PlainDate } from '@/domain/dates';
import type { Comparison, ModelVersions, MustPassFailure, PhraseRef } from '@/domain/intent-evals';
import { mustPassCount, mustPassLine } from './run';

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

/** The languages with phrases right in every run before and not now, in the order they first drop. */
export function languageDrops(comparison: Comparison): LanguageDrop[] {
  const byLanguage = new Map<string, PhraseRef[]>();
  for (const ref of comparison.regressions) {
    const phrases = byLanguage.get(ref.lang);
    if (phrases === undefined) byLanguage.set(ref.lang, [ref]);
    else phrases.push(ref);
  }
  return [...byLanguage].map(([lang, phrases]) => ({ lang, phrases }));
}

/** Raised when a must-pass phrase is wrong in any run or a language drops against the last committed result. */
export function measurementAlert(measurement: AlertMeasurement, context: AlertContext): MeasurementAlert {
  const { failures } = measurement.mustPass;
  const drops = languageDrops(measurement.comparison);
  if (failures.length === 0 && drops.length === 0) return { raise: false };

  const causes = [
    ...(failures.length === 0 ? [] : [`${mustPassCount(failures.length)} wrong`]),
    ...(drops.length === 0 ? [] : [`dropped in ${drops.map((drop) => drop.lang).join(', ')}`]),
  ];
  const title = `Intent measurement ${measurement.day}: ${causes.join('; ')}`;

  const { versions, comparison } = measurement;
  const lines = [
    `The weekly intent measurement on \`develop\`, ${measurement.day}, found ${causes.join(' and ')}.`,
    '',
    `- Models: decision \`${versions.decide}\`, generative \`${versions.read}\`.`,
    `- Compared with: ${comparison.previous === null ? 'nothing, a first measurement' : `\`${comparison.previous}\``}.`,
    `- Result file: \`${context.resultFile}\`, with its summary in the run's \`intent-measurement\` artifact.`,
    ...(context.runUrl === null ? [] : [`- Run: ${context.runUrl}`]),
  ];
  if (failures.length > 0) {
    lines.push('', '## Must-pass phrases wrong', '', `${failures.length} of the ${measurement.mustPass.phrases} must-pass phrases, each wrong in at least one run:`, '');
    for (const failure of failures) lines.push(`- ${mustPassLine(failure)}`);
  }
  if (drops.length > 0) {
    lines.push('', '## Dropped against the last committed result', '', 'Right in every run of the last committed result, not in this one.');
    for (const drop of drops) {
      lines.push('', `### ${drop.lang}`, '');
      for (const ref of drop.phrases) lines.push(`- ${ref.kind}: \`${ref.text}\`, right in ${ref.right} of ${ref.runs} runs.`);
    }
  }
  lines.push(
    '',
    '## What to do',
    '',
    `Follow \`${MEASUREMENT_ALERT_RUNBOOK}\`: re-run the workflow by hand, compare with the last committed result, ` +
      'then open a pull request that re-measures. Close this issue once that pull request is merged; the next alert opens a new one.',
  );
  return { raise: true, title, body: `${lines.join('\n')}\n`, failures, drops };
}
