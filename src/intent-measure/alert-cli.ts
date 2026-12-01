/**
 * Opens or updates the one issue labelled `intent-measurement` after the weekly
 * measurement (BCPLA-115). Run by `.github/workflows/intent-measurement.yml`:
 *
 *   npx tsx src/intent-measure/alert-cli.ts --result <file> [--live] [--run-url URL]
 *
 * Without --live (a measurement of the fake) it only says what it would have
 * raised: the fake measures the runner, not the vendor's models.
 */

/** One open issue, as much as the alert needs. */
export interface OpenIssue {
  readonly number: number;
  readonly title: string;
}

/** The repository's issues, as the alert reaches them. Tests pass an in-memory one. */
export interface IssueTracker {
  readonly openIssues: (label: string) => Promise<readonly OpenIssue[]>;
  readonly create: (issue: { readonly title: string; readonly body: string; readonly labels: readonly string[] }) => Promise<OpenIssue>;
  readonly update: (number: number, issue: { readonly title: string; readonly body: string }) => Promise<void>;
  readonly comment: (number: number, body: string) => Promise<void>;
}

export interface AlertDeps {
  readonly readFile: (path: string) => string;
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
  /** The repository's issues, or why there are none to reach. Only asked for with --live. */
  readonly tracker: () => IssueTracker | { readonly error: string };
}

/** 0 when the alert was raised or not needed, 1 when it could not be. */
export async function main(_argv: readonly string[], _deps: AlertDeps): Promise<number> {
  throw new Error('not implemented');
}
