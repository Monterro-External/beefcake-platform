/**
 * The summary's calibration and held-out sections (BCPLA-111): per language,
 * the reliability diagram and ECE, risk against coverage for `appear`, the
 * cut-off chosen on tuning phrases and checked on held-out ones, and the
 * held-out phrases as one number; and the cut-offs to set, `appear` and the
 * view link's, over every language (BCPLA-119). Kept apart from `run.ts` so the summary's
 * other sections change without touching these.
 */

import { type CutOffChoice, type CutOffRecommendation, type HeldOutScore, type LanguageCalibration, CUT_OFFS } from '@/domain/intent-calibration';
import { INTENT_THRESHOLDS } from '@/domain/intents';

function share(value: number | null): string {
  return value === null ? 'n/a' : `${Math.round(value * 1000) / 10}%`;
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

function cutOffLine(calibration: LanguageCalibration): string {
  const { cutOff, tuning, heldOut, accepted, maxWrongCards } = calibration.cutOff;
  if (cutOff === null || tuning === null) {
    const [first = 0, last = 0] = [CUT_OFFS[0], CUT_OFFS[CUT_OFFS.length - 1]];
    return `Cut-off: none from ${first.toFixed(2)} to ${last.toFixed(2)} keeps wrong cards at or under ${share(maxWrongCards)} with every must-pass phrase right on tuning phrases.`;
  }
  const tuned = `Cut-off: ${cutOff.toFixed(2)} on tuning phrases (${share(tuning.wrongCards)} wrong cards, every must-pass phrase right)`;
  if (heldOut === null) return `${tuned}; no held-out asks to accept it on.`;
  const mustPass = heldOut.mustPassWrong === 0 ? '' : `, ${plural(heldOut.mustPassWrong, 'must-pass phrase')} wrong`;
  return `${tuned}; held-out at ${cutOff.toFixed(2)}: ${share(heldOut.wrongCards)} wrong cards${mustPass}: ${accepted ? 'accepted' : 'not accepted'}.`;
}

/** One section per language, in the order given; a language with no probabilities says so. */
export function calibrationLines(languages: readonly string[], calibration: readonly LanguageCalibration[]): string[] {
  const lines = [
    '',
    '## Calibration and the cut-off',
    '',
    `Tuning phrases only: no description or cut-off is tuned on held-out phrases. The probability is the decision model's for the first intent the role may do, whatever the cut-off; \`appear\` is ${INTENT_THRESHOLDS.appear.toFixed(2)} now. Errors piled on one pair of intents mean rewrite the descriptions; right picks at low probability, or errors spread evenly, mean move the cut-off; never both in one pull request.`,
  ];
  for (const lang of languages) {
    lines.push('', `### ${lang}`, '');
    const mine = calibration.find((each) => each.lang === lang);
    if (mine === undefined) {
      lines.push("No ask carried the decision model's probabilities.");
      continue;
    }
    const binned = mine.reliability.reduce((total, bin) => total + bin.asks, 0);
    lines.push(
      `Reliability of the intent question: ${binned} asks the on-topic check let through. ECE ${share(mine.ece)}.`,
      '',
      '| Probability | Asks | Mean probability | Right first intent |',
      '|---|---|---|---|',
    );
    for (const bin of mine.reliability) {
      lines.push(
        `| ${bin.low.toFixed(1)} to ${bin.high.toFixed(1)} | ${bin.asks} | ${bin.meanProbability === null ? 'n/a' : bin.meanProbability.toFixed(2)} | ${share(bin.accuracy)} |`,
      );
    }
    lines.push(
      '',
      'Risk against coverage for `appear`:',
      '',
      '| Cut-off | Intent cards (coverage) | Wrong of those (risk) | Wrong cards (of all asks) | Must-pass phrases wrong |',
      '|---|---|---|---|---|',
    );
    for (const row of mine.riskCoverage) {
      lines.push(
        `| ${row.cutOff.toFixed(2)} | ${share(row.coverage)} | ${share(row.risk)} | ${share(row.wrongCards)} | ${row.mustPassWrong} |`,
      );
    }
    lines.push('', cutOffLine(mine));
  }
  return lines;
}

/** The held-out phrases, one number per language. */
export function heldOutLines(heldOut: readonly HeldOutScore[]): string[] {
  const lines = [
    '',
    '## Held-out phrases',
    '',
    'Scored apart and read only to accept a change: no held-out phrase is listed in this summary. Right as in the comparison: the right card decision, every typed detail read right and nothing filled the text lacks.',
    '',
    '| Language | Held-out asks right |',
    '|---|---|',
  ];
  for (const score of heldOut) {
    const interval = score.interval === null ? '' : ` (${share(score.interval.low)} to ${share(score.interval.high)})`;
    lines.push(`| ${score.lang} | ${share(score.share)}${interval} of ${score.asks} |`);
  }
  return lines;
}

/** The line that says how many held-out phrases or asks a list leaves out. None when it leaves none out. */
export function heldOutNote(count: number, noun: 'phrases' | 'asks' = 'phrases'): string[] {
  return count === 0 ? [] : [`- ${plural(count, `held-out ${noun.slice(0, -1)}`)} not listed.`];
}

const CONSTANTS: Readonly<Record<CutOffRecommendation['constant'], { readonly title: string; readonly reads: string }>> = {
  appear: { title: 'intent cards', reads: 'Read over every phrase.' },
  viewLink: {
    title: 'view links',
    reads: 'Read over the view and no intent phrases; a pick is the view the link would open, and no must-pass phrase checks a view link.',
  },
};

function heldOutCell(choice: CutOffChoice): string {
  if (choice.cutOff === null) return 'n/a';
  if (choice.heldOut === null) return 'no held-out asks';
  const mustPass = choice.heldOut.mustPassWrong === 0 ? '' : `, ${plural(choice.heldOut.mustPassWrong, 'must-pass phrase')} wrong`;
  return `${share(choice.heldOut.wrongCards)} wrong${mustPass}`;
}

function choiceRow(label: string, choice: CutOffChoice): string {
  const cutOff = choice.cutOff === null ? 'none' : choice.cutOff.toFixed(2);
  const tuning = choice.tuning === null ? 'n/a' : share(choice.tuning.wrongCards);
  return `| ${label} | ${cutOff} | ${tuning} | ${heldOutCell(choice)} | ${choice.accepted ? 'yes' : 'no'} |`;
}

/** What to do with the constant: the value to set it to, or why it stays. */
function changeLine(recommendation: CutOffRecommendation): string {
  const { constant, now, overall, change } = recommendation;
  const name = `\`INTENT_THRESHOLDS.${constant}\``;
  const prefix = `Now ${now.toFixed(2)}.`;
  if (change !== null) return `${prefix} Set ${name} to ${change.toFixed(2)}.`;
  const leave = `${prefix} Leave ${name} at ${now.toFixed(2)}`;
  if (overall.cutOff === null) {
    if ((recommendation.riskCoverage[0]?.asks ?? 0) === 0) return `${leave}: the intent engine answered no tuning ask to choose on.`;
    const [first = 0, last = 0] = [CUT_OFFS[0], CUT_OFFS[CUT_OFFS.length - 1]];
    return `${leave}: no cut-off from ${first.toFixed(2)} to ${last.toFixed(2)} meets the bar on tuning phrases.`;
  }
  const cutOff = overall.cutOff.toFixed(2);
  if (overall.heldOut === null) return `${leave}: no held-out asks to accept ${cutOff} on.`;
  if (!overall.accepted) return `${leave}: the held-out asks do not meet the bar at ${cutOff}.`;
  return `${leave}: the measurement names the value it has.`;
}

/** The cut-offs to set: each constant's recommendation over every language and per language, and what to change. */
export function cutOffLines(recommendations: readonly CutOffRecommendation[]): string[] {
  const bar = recommendations[0]?.overall.maxWrongCards;
  const lines = [
    '',
    '## The cut-offs to set',
    '',
    `One constant each serves every language, so the "All languages" row is the one to set. Each is the lowest cut-off whose tuning asks keep wrong ones at or under ${share(bar ?? null)} of all asks with every must-pass phrase right, accepted when the held-out asks meet the same at that cut-off. Set them from a live measurement only, in a pull request that rewrites no description (ADR-0011), and measure again: no language's held-out score may drop.`,
  ];
  for (const recommendation of recommendations) {
    const { title, reads } = CONSTANTS[recommendation.constant];
    const view = recommendation.constant === 'viewLink';
    lines.push(
      '',
      `### \`INTENT_THRESHOLDS.${recommendation.constant}\`: ${title}`,
      '',
      changeLine(recommendation),
      '',
      reads,
      '',
      '| Languages | Cut-off on tuning | Wrong on tuning | Held-out at the cut-off | Accepted |',
      '|---|---|---|---|---|',
      choiceRow('All languages', recommendation.overall),
      ...recommendation.byLanguage.map(({ lang, choice }) => choiceRow(lang, choice)),
      '',
      'Risk against coverage, every language\'s tuning asks:',
      '',
      view
        ? '| Cut-off | Shown (coverage) | Wrong of those (risk) | Wrong (of all asks) |'
        : '| Cut-off | Shown (coverage) | Wrong of those (risk) | Wrong (of all asks) | Must-pass phrases wrong |',
      view ? '|---|---|---|---|' : '|---|---|---|---|---|',
    );
    for (const row of recommendation.riskCoverage) {
      const cells = [row.cutOff.toFixed(2), share(row.coverage), share(row.risk), share(row.wrongCards), ...(view ? [] : [String(row.mustPassWrong)])];
      lines.push(`| ${cells.join(' | ')} |`);
    }
  }
  return lines;
}
