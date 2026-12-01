/**
 * The weekly live measurement's workflow (BCPLA-115, ADR-0010): the only
 * workflow holding the vendor and Langfuse keys, never run by a pull request
 * or a push, and committing nothing.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const DIR = '.github/workflows';
const MEASUREMENT = 'intent-measurement.yml';
const LIVE_SECRET = /secrets\.(TYPESAFE_API_KEY|GRUNDEN_API_KEY|LANGFUSE_[A-Z_]+)/;

const workflows = readdirSync(DIR)
  .filter((name) => /\.ya?ml$/.test(name))
  .map((name) => ({ name, text: readFileSync(join(DIR, name), 'utf8') }));

function measurementWorkflow(): { on: Record<string, unknown>; permissions: Record<string, string>; text: string } {
  const file = workflows.find((each) => each.name === MEASUREMENT);
  if (file === undefined) throw new Error(`${DIR}/${MEASUREMENT} is missing`);
  return { ...(parse(file.text) as { on: Record<string, unknown>; permissions: Record<string, string> }), text: file.text };
}

describe('the weekly intent measurement workflow', () => {
  it('is triggered only by its weekly schedule and by hand', () => {
    const { on } = measurementWorkflow();
    expect(Object.keys(on).sort()).toEqual(['schedule', 'workflow_dispatch']);
  });

  it('runs on Monday at 05:00 UTC', () => {
    expect(measurementWorkflow().on.schedule).toEqual([{ cron: '0 5 * * 1' }]);
  });

  it('measures develop', () => {
    expect(measurementWorkflow().text).toMatch(/ref:\s*develop/);
  });

  it('holds the vendor and Langfuse keys', () => {
    const { text } = measurementWorkflow();
    for (const secret of ['TYPESAFE_API_KEY', 'GRUNDEN_API_KEY', 'LANGFUSE_PUBLIC_KEY', 'LANGFUSE_SECRET_KEY', 'LANGFUSE_BASE_URL']) {
      expect(text).toContain(`secrets.${secret}`);
    }
  });

  it('may write issues but never the repository contents', () => {
    expect(measurementWorkflow().permissions).toEqual({ contents: 'read', issues: 'write' });
  });

  it('is the only workflow that references the vendor or Langfuse keys', () => {
    const others = workflows.filter((each) => each.name !== MEASUREMENT && LIVE_SECRET.test(each.text)).map((each) => each.name);
    expect(others).toEqual([]);
  });
});
