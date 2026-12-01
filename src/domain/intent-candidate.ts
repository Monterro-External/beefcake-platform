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
import type { ModelVersions } from './intent-evals';

/** The version to measure for one or both models in place of the pinned one. */
export type Candidate = Partial<ModelVersions>;

/** The models a candidate can name, as `--candidate <model>=<version>` spells them. */
export const CANDIDATE_MODELS = ['decide', 'read'] as const;

/** What a candidate result's file name carries, so it is never read as the last committed result. */
export const CANDIDATE_MARK = 'candidate';

/** The candidate named by each `--candidate <model>=<version>`, or why it is not one. */
export function parseCandidate(_values: readonly string[]): Candidate | { readonly error: string } {
  throw new Error('not implemented');
}

/** The pinned versions with the candidate's in place of those it names. */
export function candidateVersions(_pinned: ModelVersions, _candidate: Candidate): ModelVersions {
  throw new Error('not implemented');
}

/** A candidate result's file name: the day, "candidate", the candidate's versions, "vs" and the pinned ones. */
export function candidateFileName(_day: PlainDate, _pinned: ModelVersions, _candidate: ModelVersions, _label = ''): string {
  throw new Error('not implemented');
}

/** Whether a result file is a candidate's, by its name. */
export function isCandidateFileName(_file: string): boolean {
  throw new Error('not implemented');
}
