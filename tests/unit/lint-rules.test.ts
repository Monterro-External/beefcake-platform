/**
 * These tests run the project's real eslint.config.mjs through ESLint's Node
 * API against small snippets at virtual paths. They are the guard for the
 * rule blocks from BCPLA-131/BCPLA-133 (pure domain, deterministic seed) and
 * BCPLA-124 (tenant isolation): because they load the live config file
 * rather than a copy of its rules, deleting or weakening any block, or one
 * block overriding another's rule, makes the matching assertions below fail.
 */
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { ESLint } from 'eslint';
import { describe, expect, it, beforeAll } from 'vitest';

const root = fileURLToPath(new URL('../../', import.meta.url));

let eslint: ESLint;

beforeAll(() => {
  eslint = new ESLint({
    cwd: root,
    overrideConfigFile: path.join(root, 'eslint.config.mjs'),
  });
});

async function lint(relPath: string, code: string) {
  const [result] = await eslint.lintText(code, { filePath: path.join(root, relPath) });
  return (result?.messages ?? []).map((m) => ({ ruleId: m.ruleId, message: m.message }));
}

describe('pure domain lint', () => {
  it('rejects a database import', async () => {
    const messages = await lint('src/domain/probe.ts', "import { getDb } from '@/db/client';\nexport const x = getDb;\n");
    expect(messages).toContainEqual(
      expect.objectContaining({
        ruleId: '@typescript-eslint/no-restricted-imports',
        message: expect.stringContaining('free of the database'),
      }),
    );
  });

  it('rejects an app-clock import', async () => {
    const messages = await lint('src/domain/probe.ts', "import { clock } from '@/lib/clock';\nexport const c = clock;\n");
    expect(messages).toContainEqual(
      expect.objectContaining({
        ruleId: '@typescript-eslint/no-restricted-imports',
        message: expect.stringContaining('the app clock'),
      }),
    );
  });

  it('rejects any other non-domain app import', async () => {
    const messages = await lint('src/domain/probe.ts', "import { createIntegrations } from '@/integrations';\nexport const i = createIntegrations;\n");
    expect(messages).toContainEqual(expect.objectContaining({ ruleId: '@typescript-eslint/no-restricted-imports' }));
  });

  it('rejects importing drizzle-orm directly', async () => {
    const messages = await lint('src/domain/probe.ts', "import { eq } from 'drizzle-orm';\nexport const e = eq;\n");
    expect(messages).toContainEqual(expect.objectContaining({ ruleId: '@typescript-eslint/no-restricted-imports' }));
  });

  it('rejects importing better-sqlite3 directly', async () => {
    const messages = await lint('src/domain/probe.ts', "import Database from 'better-sqlite3';\nexport const d = Database;\n");
    expect(messages).toContainEqual(expect.objectContaining({ ruleId: '@typescript-eslint/no-restricted-imports' }));
  });

  it('rejects Date.now()', async () => {
    const messages = await lint('src/domain/probe.ts', 'export const n = Date.now();\n');
    expect(messages).toContainEqual(
      expect.objectContaining({
        ruleId: 'no-restricted-properties',
        message: expect.stringContaining('Pass it as an argument'),
      }),
    );
  });

  it('rejects a zero-argument new Date()', async () => {
    const messages = await lint('src/domain/probe.ts', 'export const d = new Date();\n');
    expect(messages).toContainEqual(
      expect.objectContaining({
        ruleId: 'no-restricted-syntax',
        message: expect.stringContaining('Pass it as an argument'),
      }),
    );
  });

  it('accepts new Date(x)', async () => {
    const messages = await lint('src/domain/probe.ts', 'export const d = new Date(123);\n');
    expect(messages.filter((m) => m.message.includes('new Date()'))).toEqual([]);
  });

  it('accepts a domain-to-domain import', async () => {
    const messages = await lint('src/domain/probe.ts', "import { something } from '@/domain/dates';\nexport const z = something;\n");
    expect(messages.filter((m) => m.ruleId === '@typescript-eslint/no-restricted-imports')).toEqual([]);
  });

  it('accepts an import of the seeded random generator', async () => {
    const messages = await lint('src/domain/probe.ts', "import { createRng } from '@/lib/rng';\nexport const r = createRng(1);\n");
    expect(messages.filter((m) => m.ruleId === '@typescript-eslint/no-restricted-imports')).toEqual([]);
  });

  it('accepts a relative import', async () => {
    const messages = await lint('src/domain/probe.ts', "import { something } from './dates';\nexport const z = something;\n");
    expect(messages.filter((m) => m.ruleId === '@typescript-eslint/no-restricted-imports')).toEqual([]);
  });

  it('accepts a pure npm package import', async () => {
    const messages = await lint('src/domain/probe.ts', "import { tz } from '@date-fns/tz';\nexport const a = tz;\n");
    expect(messages.filter((m) => m.ruleId === '@typescript-eslint/no-restricted-imports')).toEqual([]);
  });

  it('keeps the UTC-day rule firing in domain code', async () => {
    const messages = await lint('src/domain/probe.ts', 'const t = `T00:00:00.000Z`;\n');
    expect(messages).toContainEqual(expect.objectContaining({ message: expect.stringContaining('site-local day') }));
  });

  it('keeps the no-enum rule firing in domain code', async () => {
    const messages = await lint('src/domain/probe.ts', 'enum Foo {\n  A,\n  B,\n}\nexport { Foo };\n');
    expect(messages).toContainEqual(expect.objectContaining({ message: expect.stringContaining('instead of enum') }));
  });

  it('exempts dates.ts from the UTC-day rule only', async () => {
    const utcDay = await lint('src/domain/dates.ts', 'const t = `T00:00:00.000Z`;\n');
    expect(utcDay.filter((m) => m.message.includes('site-local day'))).toEqual([]);

    const noEnum = await lint('src/domain/dates.ts', 'enum Foo {\n  A,\n  B,\n}\nexport { Foo };\n');
    expect(noEnum).toContainEqual(expect.objectContaining({ message: expect.stringContaining('instead of enum') }));

    const zeroArgDate = await lint('src/domain/dates.ts', 'export const d = new Date();\n');
    expect(zeroArgDate).toContainEqual(expect.objectContaining({ ruleId: 'no-restricted-syntax' }));
  });
});

describe('tenant isolation lint', () => {
  const restricted = (messages: { ruleId: string | null }[]) =>
    messages.filter((m) => m.ruleId === '@typescript-eslint/no-restricted-imports');

  it('rejects a table import outside the repositories', async () => {
    const messages = await lint('src/app/probe.ts', "import { members } from '@/db/schema';\nexport const m = members;\n");
    expect(messages).toContainEqual(
      expect.objectContaining({
        ruleId: '@typescript-eslint/no-restricted-imports',
        message: expect.stringContaining('through a repository'),
      }),
    );
  });

  it('rejects a relative db handle import outside the repositories', async () => {
    const messages = await lint('src/jobs/probe.ts', "import { getDb } from '../db/client';\nexport const d = getDb;\n");
    expect(restricted(messages)).not.toEqual([]);
  });

  it('accepts a type-only table import', async () => {
    const messages = await lint('src/app/probe.ts', "import type { members } from '@/db/schema';\nexport type M = typeof members;\n");
    expect(restricted(messages)).toEqual([]);
  });

  it('accepts a table import inside the repositories', async () => {
    const messages = await lint('src/db/repositories/probe.ts', "import { members } from '@/db/schema';\nexport const m = members;\n");
    expect(restricted(messages)).toEqual([]);
  });

  it('rejects a relative table import in domain code', async () => {
    const messages = await lint('src/domain/probe.ts', "import { members } from '../db/schema';\nexport const m = members;\n");
    expect(messages).toContainEqual(
      expect.objectContaining({
        ruleId: '@typescript-eslint/no-restricted-imports',
        message: expect.stringContaining('through a repository'),
      }),
    );
  });
});

describe('deterministic seed lint', () => {
  it('rejects Math.random under src/db/seed', async () => {
    const messages = await lint('src/db/seed/probe.ts', 'export const n = Math.random();\n');
    expect(messages).toContainEqual(
      expect.objectContaining({
        ruleId: 'no-restricted-properties',
        message: expect.stringContaining('createRng'),
      }),
    );
  });

  it('allows Math.random outside the seed', async () => {
    const messages = await lint('src/lib/probe.ts', 'export const n = Math.random();\n');
    expect(messages.filter((m) => m.ruleId === 'no-restricted-properties')).toEqual([]);
  });
});
