/**
 * The migration check (BCPLA-134) runs inside the existing "Lint, typecheck,
 * unit tests" job, on pull requests only, with enough history fetched to reach
 * the merge base. Prior art: tests/unit/intent-measurement-workflow.test.ts.
 */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

interface Step {
  readonly name?: string;
  readonly run?: string;
  readonly if?: string;
  readonly with?: Record<string, unknown>;
  readonly uses?: string;
}

interface Workflow {
  readonly jobs: Record<string, { readonly steps: readonly Step[] }>;
}

function checkJobSteps(): readonly Step[] {
  const workflow = parse(readFileSync('.github/workflows/ci.yml', 'utf8')) as Workflow;
  const job = workflow.jobs.check;
  if (job === undefined) throw new Error('the "check" job (Lint, typecheck, unit tests) is missing');
  return job.steps;
}

describe('the migration check step in the lint, typecheck, unit tests job', () => {
  it('runs the migration check script', () => {
    const step = checkJobSteps().find((s) => (s.run ?? '').includes('migration:check') || (s.run ?? '').includes('migration-check.cjs'));
    expect(step, 'add a step running the migration check to the "check" job').toBeDefined();
  });

  it('runs on pull requests only, not on a push', () => {
    const step = checkJobSteps().find((s) => (s.run ?? '').includes('migration:check') || (s.run ?? '').includes('migration-check.cjs'));
    expect(step?.if ?? '').toMatch(/pull_request/);
  });

  it('checks out enough history to reach the merge base', () => {
    const checkout = checkJobSteps().find((s) => s.uses?.startsWith('actions/checkout'));
    expect(checkout?.with?.['fetch-depth']).toBe(0);
  });
});
