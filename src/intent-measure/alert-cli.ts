/**
 * Opens or updates the one issue labelled `intent-measurement` after the weekly
 * measurement (BCPLA-115). Run by `.github/workflows/intent-measurement.yml`:
 *
 *   npx tsx src/intent-measure/alert-cli.ts --result <file> [--live] [--run-url URL]
 *
 * Without --live (a measurement of the fake) it only says what it would have
 * raised: the fake measures the runner, not the vendor's models.
 */

import { readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type AlertMeasurement, MEASUREMENT_ALERT_LABEL, measurementAlert } from './alert';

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

interface AlertArgs {
  readonly result: string;
  readonly live: boolean;
  readonly runUrl: string | null;
}

function parseArgs(argv: readonly string[]): AlertArgs | { readonly error: string } {
  let result = '';
  let live = false;
  let runUrl: string | null = null;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--live') live = true;
    else if (arg === '--result') result = argv[(i += 1)] ?? '';
    else if (arg === '--run-url') runUrl = argv[(i += 1)] || null;
    else return { error: `Unknown option ${arg ?? ''}.` };
  }
  if (result === '') return { error: '--result takes the measurement\'s result file.' };
  return { result, live, runUrl };
}

function isMeasurement(value: unknown): value is AlertMeasurement {
  if (typeof value !== 'object' || value === null) return false;
  const { day, versions, mustPass, comparison } = value as Record<string, unknown>;
  return typeof day === 'string' && typeof versions === 'object' && typeof mustPass === 'object' && typeof comparison === 'object';
}

/** 0 when the alert was raised or not needed, 1 when it could not be. */
export async function main(argv: readonly string[], deps: AlertDeps): Promise<number> {
  const args = parseArgs(argv);
  if ('error' in args) {
    deps.stderr(`${args.error}\nUsage: alert-cli.ts --result <file> [--live] [--run-url URL]\n`);
    return 1;
  }
  let measurement: unknown;
  try {
    measurement = JSON.parse(deps.readFile(args.result));
  } catch (error) {
    deps.stderr(`Could not read ${args.result}: ${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
  if (!isMeasurement(measurement)) {
    deps.stderr(`${args.result} is not a measurement's result file.\n`);
    return 1;
  }

  const alert = measurementAlert(measurement, { resultFile: basename(args.result), runUrl: args.runUrl });
  if (!alert.raise) {
    deps.stdout('No must-pass phrase wrong and no language dropped against the last committed result: no issue opened or updated.\n');
    return 0;
  }
  if (!args.live) {
    deps.stdout(`Measured against the fake: no issue opened or updated. Against the live models it would say:\n\n# ${alert.title}\n\n${alert.body}`);
    return 0;
  }

  const tracker = deps.tracker();
  if ('error' in tracker) {
    deps.stderr(`Could not reach the repository's issues: ${tracker.error}\n`);
    return 1;
  }
  // The oldest open one: there is only ever meant to be one.
  const [open] = [...(await tracker.openIssues(MEASUREMENT_ALERT_LABEL))].sort((a, b) => a.number - b.number);
  if (open === undefined) {
    const created = await tracker.create({ title: alert.title, body: alert.body, labels: [MEASUREMENT_ALERT_LABEL] });
    deps.stdout(`Opened issue #${created.number}: ${alert.title}\n`);
  } else {
    await tracker.update(open.number, { title: alert.title, body: alert.body });
    // A comment notifies whoever watches the issue; an edited body does not.
    await tracker.comment(open.number, `${alert.title}${args.runUrl === null ? '' : ` (${args.runUrl})`}. The description now holds this run.`);
    deps.stdout(`Updated issue #${open.number}: ${alert.title}\n`);
  }
  return 0;
}

/** The repository's issues over GitHub's REST API, with the workflow's token. */
export function githubTracker(env: NodeJS.ProcessEnv): IssueTracker | { readonly error: string } {
  const token = env.GITHUB_TOKEN ?? '';
  const repository = env.GITHUB_REPOSITORY ?? '';
  if (token === '' || repository === '') return { error: 'GITHUB_TOKEN and GITHUB_REPOSITORY are not both set.' };
  const api = `${env.GITHUB_API_URL ?? 'https://api.github.com'}/repos/${repository}`;
  const request = async (method: string, path: string, body?: unknown): Promise<unknown> => {
    const response = await fetch(`${api}${path}`, {
      method,
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${token}`,
        'x-github-api-version': '2022-11-28',
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`GitHub ${method} ${path}: ${response.status} ${await response.text()}`);
    return response.json();
  };
  return {
    openIssues: async (label) => {
      const issues = (await request('GET', `/issues?state=open&per_page=100&labels=${encodeURIComponent(label)}`)) as {
        number: number;
        title: string;
        pull_request?: unknown;
      }[];
      return issues.filter((issue) => issue.pull_request === undefined).map(({ number, title }) => ({ number, title }));
    },
    create: async (issue) => {
      const { number, title } = (await request('POST', '/issues', issue)) as OpenIssue;
      return { number, title };
    },
    update: async (number, issue) => {
      await request('PATCH', `/issues/${number}`, issue);
    },
    comment: async (number, body) => {
      await request('POST', `/issues/${number}/comments`, { body });
    },
  };
}

// Only when run as a script: a test imports `main` and calls it itself.
if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  void main(process.argv.slice(2), {
    readFile: (path) => readFileSync(path, 'utf8'),
    stdout: (text) => void process.stdout.write(text),
    stderr: (text) => void process.stderr.write(text),
    tracker: () => githubTracker(process.env),
  })
    .catch((error: unknown) => {
      process.stderr.write(`${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
      return 1;
    })
    .then((code) => {
      process.exitCode = code;
    });
}
