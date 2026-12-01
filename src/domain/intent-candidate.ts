/**
 * A candidate version (glossary "Measuring the intent engine", BCPLA-114): a
 * model version measured beside the pinned one, for one run of
 * `npm run intent:measure -- --candidate`, to see whether switching would be
 * better, faster or cheaper. The intent box never uses one; switching is a
 * pull request that pins it (ADR-0010).
 *
 * Pure: naming a candidate, the versions it gives and its result file's name.
 */

import type { PlainDate } from './dates';
import { type ModelVersions, slug } from './intent-evals';

/** The version to measure for one or both models in place of the pinned one. */
export type Candidate = Partial<ModelVersions>;

/** What a candidate result's file name carries, so it is never read as the last committed result. */
export const CANDIDATE_MARK = 'candidate';

/** A version as a vendor names it: no spaces, nothing a file name could not hold. */
const VERSION = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;

/** The candidate named by each `--candidate <model>=<version>`, or why it is not one. */
export function parseCandidate(values: readonly string[]): Candidate | { readonly error: string } {
  const candidate: { decide?: string; read?: string } = {};
  for (const value of values) {
    const at = value.indexOf('=');
    const model = at < 0 ? value : value.slice(0, at);
    const version = at < 0 ? '' : value.slice(at + 1);
    if (model !== 'decide' && model !== 'read') {
      return { error: `--candidate takes decide=VERSION or read=VERSION, not "${value}".` };
    }
    if (!VERSION.test(version)) return { error: `--candidate ${model}= takes a model version, such as jev-1.15.0.` };
    if (candidate[model] !== undefined) return { error: `--candidate names the ${model} model twice.` };
    candidate[model] = version;
  }
  return candidate;
}

/** The pinned versions with the candidate's in place of those it names. */
export function candidateVersions(pinned: ModelVersions, candidate: Candidate): ModelVersions {
  return { decide: candidate.decide ?? pinned.decide, read: candidate.read ?? pinned.read };
}

/** A candidate result's file name: the day, "candidate", the candidate's versions, "vs" and the pinned ones. */
export function candidateFileName(day: PlainDate, pinned: ModelVersions, candidate: ModelVersions, label = ''): string {
  const change = slug(label);
  const versions = (each: ModelVersions): string => `${slug(each.decide)}-${slug(each.read)}`;
  return `${day}-${CANDIDATE_MARK}-${versions(candidate)}-vs-${versions(pinned)}${change === '' ? '' : `-${change}`}.json`;
}

/** Whether a result file is a candidate's, by its name. */
export function isCandidateFileName(file: string): boolean {
  return /^\d{4}-\d{2}-\d{2}-candidate-/.test(file);
}
