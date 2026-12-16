/**
 * The weekly reading of intent box traces (BCPLA-107), the parts an engineer
 * runs. The reading itself is the CSM's, in Langfuse; the runbook is
 * docs/runbooks/intent-box-weekly-reading.md.
 *
 *   npm run intent:reading -- setup                 the mistake labels and the queue
 *   npm run intent:reading -- queue [--first-week]  the week's asks into the queue
 *   npm run intent:reading -- note                  the week's counts for the pilot ticket
 *   npm run intent:reading -- drafts [--lang sv]    labelled traces into phrase drafts
 *   npm run intent:reading -- add <drafts file>     completed drafts into the phrase set
 *
 * Every command but `add` needs the three LANGFUSE_* settings of the Langfuse
 * the pilot's asks are logged to. Never run by a test or by CI.
 *
 * `--now <day or instant>` reads as if it were then, as the jobs do: `queue
 * --now 2026-12-21` fills the queue with the week of 14 to 20 December. For a
 * demo or a catch-up; the weekly reading itself runs on the real day.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { type PlainDate, type Timezone, isPlainDate, localDay, startOfDay } from '@/domain/dates';
import { type Phrase, PHRASE_KINDS } from '@/domain/intent-evals';
import { READING_QUEUE, READING_SAMPLE, weeklyNote } from '@/domain/intent-reading';
import { INTENT_ROLES } from '@/domain/intents';
import { wallClock } from '@/lib/clock';
import { type IntentEnv, createIntegrations, langfuseKeys } from '@/integrations';
import type { ReadingLangfuse } from '@/integrations/langfuse/reading';
import { type PhraseDraft, addDrafts, draftsFromLangfuse, phraseSetFile } from './drafts';
import { readWeek } from './note';
import { fillReadingQueue } from './queue';
import { setUpReading } from './setup';

export const PHRASES_FILE = 'tests/intent-phrases/phrases.json';
/** Where drafts go: under data/, never committed, and gone once added. */
export const DRAFTS_DIR = 'data/phrase-drafts';

const HELP = `
The weekly reading of intent box traces (docs/runbooks/intent-box-weekly-reading.md).

  npm run intent:reading -- setup
      Creates a boolean score config per mistake label and the annotation queue
      ${READING_QUEUE}. Run again, it changes nothing.

  npm run intent:reading -- queue [--first-week | --size N]
      Adds last week's asks to the queue: reported, missed, dismissed and
      corrected first, then a random sample. ${READING_SAMPLE.weekly} asks, ${READING_SAMPLE.firstWeek} with --first-week.
      Run again in the same week, it adds only what is missing.

  npm run intent:reading -- note
      Last week's mistake counts per label, missed asks per view and outcomes,
      as Markdown for the pilot ticket.

  npm run intent:reading -- drafts [--lang sv|no|fi|da|en] [--out FILE]
      Every trace labelled add-to-phrase-set in the last 30 days as a phrase
      draft, masks replaced by seed values. Default out: ${DRAFTS_DIR}/<today>.json

  --now DAY        With queue, note or drafts: as if it were DAY (2026-12-21)
                   or that instant with its zone (2026-12-21T09:00:00Z or
                   +01:00), so "last week" is the week before it.

  npm run intent:reading -- add FILE
      Appends the completed drafts in FILE to ${PHRASES_FILE}, held out or
      tuning so that a third of each language and kind stays held out. Drafts
      not completed stay in FILE with the reason.

Every command but add needs LANGFUSE_BASE_URL, LANGFUSE_PUBLIC_KEY and
LANGFUSE_SECRET_KEY for the Langfuse the asks are logged to.
`;

const draftSchema = z.object({
  traceId: z.string(),
  labels: z.array(z.string()),
  answered: z.string().nullable(),
  outcome: z.string().nullable(),
  lang: z.string().nullable(),
  kind: z.enum(PHRASE_KINDS).nullable(),
  text: z.string(),
  expect: z.string().nullable(),
  signpost: z.string().optional(),
  view: z.string().optional(),
  role: z.enum(INTENT_ROLES).optional(),
  typed: z.record(z.string(), z.string()).optional(),
  mustPass: z.boolean().nullable(),
  // A real calendar day, not only its shape: a typo like 2026-13-45 is refused here.
  source: z.string().transform((value, ctx): PlainDate => {
    if (isPlainDate(value)) return value;
    ctx.addIssue({ code: 'custom', message: `source ${value} is not a real day (YYYY-MM-DD)` });
    return z.NEVER;
  }),
  reason: z.string().optional(),
});

/** The CSM reads in Stockholm: a drafts file is named by the day there. */
const READING_TIMEZONE: Timezone = 'Europe/Stockholm';

/** Where \`drafts\` writes when no --out is given: the file of the day it runs. */
export function draftsFile(now: Date): string {
  return `${DRAFTS_DIR}/${localDay(now, READING_TIMEZONE)}.json`;
}

export interface CliDeps {
  readonly env: IntentEnv;
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
  readonly now: () => Date;
  /** The reading client for the environment's Langfuse, or null when it lacks a setting. */
  readonly langfuse: (env: IntentEnv) => ReadingLangfuse | null;
}

export const DEFAULT_DEPS: CliDeps = {
  env: process.env,
  stdout: (text) => void process.stdout.write(text),
  stderr: (text) => void process.stderr.write(text),
  now: wallClock,
  // Without the settings createIntegrations() gives the fake, which would read nothing real: refuse instead.
  langfuse: (env) => (langfuseKeys(env) === null ? null : createIntegrations({ env }).reading),
};

const INSTANT_WITH_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/;

/** The day or instant `--now` names, or the clock's now without it. A day is its midnight in Stockholm, where the reading's weeks run. */
export function readingNow(argv: readonly string[], clockNow: () => Date): Date | { readonly error: string } {
  const at = argv.indexOf('--now');
  if (at === -1) return clockNow();
  const value = argv[at + 1] ?? '';
  if (isPlainDate(value)) return startOfDay(value, READING_TIMEZONE);
  // An instant names its zone: a bare time would be read in the host's zone, and
  // the same command would pick another week on another machine.
  const now = new Date(value);
  return INSTANT_WITH_ZONE.test(value) && !Number.isNaN(now.getTime())
    ? now
    : { error: `--now takes a day (2026-12-21) or an instant with its zone (2026-12-21T09:00:00Z), not "${value}".` };
}

function option(argv: readonly string[], name: string): string | undefined {
  const at = argv.indexOf(name);
  return at === -1 ? undefined : argv[at + 1];
}

function readPhraseSet(): { readonly about: string; readonly phrases: Phrase[] } {
  return JSON.parse(readFileSync(PHRASES_FILE, 'utf8')) as { about: string; phrases: Phrase[] };
}

function writeJson(file: string, value: unknown): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

/** Completed drafts into the phrase set. Needs no Langfuse: the drafts already hold everything. */
function add(file: string | undefined, deps: CliDeps): number {
  if (file === undefined || !existsSync(file)) {
    deps.stderr(`add takes the drafts file written by drafts.\n${HELP}`);
    return 1;
  }
  const parsed = z.array(draftSchema).safeParse(JSON.parse(readFileSync(file, 'utf8')));
  if (!parsed.success) {
    deps.stderr(`${file} is not a list of phrase drafts: ${parsed.error.message}\n`);
    return 1;
  }
  const drafts: PhraseDraft[] = parsed.data.map(({ reason: _reason, ...draft }) => draft);
  const set = readPhraseSet();
  const outcome = addDrafts(set.phrases, drafts);
  if (outcome.added.length > 0) writeFileSync(PHRASES_FILE, phraseSetFile(set.about, [...outcome.phrases]));
  // What could not be added stays in the file, each with why, for the next try.
  const left = drafts.flatMap((draft) => {
    const refused = outcome.refused.find((each) => each.text === draft.text);
    return refused === undefined ? [] : [{ ...draft, reason: refused.reason }];
  });
  writeJson(file, left);

  deps.stdout(`### Phrases added\n\n`);
  deps.stdout(
    outcome.added.length === 0
      ? 'None.\n'
      : `${outcome.added.map((phrase) => `- ${phrase.lang} ${phrase.kind}${phrase.mustPass ? ', must-pass' : ''} (${phrase.source}, ${phrase.split}): ${phrase.text}`).join('\n')}\n`,
  );
  if (outcome.refused.length > 0) {
    deps.stderr(`\n${outcome.refused.length} draft(s) left in ${file}:\n${outcome.refused.map((r) => `- ${r.text}: ${r.reason}`).join('\n')}\n`);
  }
  return outcome.refused.length === 0 ? 0 : 2;
}

/** 0 when done, 1 when nothing could be done, 2 when `add` left drafts behind or `setup` found something to fix. */
export async function main(argv: readonly string[], deps: CliDeps = DEFAULT_DEPS): Promise<number> {
  const [command] = argv;
  if (command === undefined || command === '--help') {
    deps.stdout(HELP);
    return command === undefined ? 1 : 0;
  }
  if (command === 'add') return add(argv[1], deps);
  if (!['setup', 'queue', 'note', 'drafts'].includes(command)) {
    deps.stderr(`Unknown command ${command}.\n${HELP}`);
    return 1;
  }

  const langfuse = deps.langfuse(deps.env);
  if (langfuse === null) {
    deps.stderr('Set LANGFUSE_BASE_URL, LANGFUSE_PUBLIC_KEY and LANGFUSE_SECRET_KEY for the Langfuse to read. Nothing was sent.\n');
    return 1;
  }
  const now = readingNow(argv, deps.now);
  if (!(now instanceof Date)) {
    deps.stderr(`${now.error}\n`);
    return 1;
  }

  if (command === 'setup') {
    const outcome = await setUpReading(langfuse);
    if (!outcome.ok) {
      deps.stderr(`${outcome.message}\n`);
      return 1;
    }
    for (const made of outcome.created) deps.stdout(`created   ${made}\n`);
    for (const kept of outcome.unchanged) deps.stdout(`unchanged ${kept}\n`);
    for (const problem of outcome.problems) deps.stderr(`to fix    ${problem}\n`);
    return outcome.problems.length === 0 ? 0 : 2;
  }

  if (command === 'queue') {
    const sizeOption = option(argv, '--size');
    const size = argv.includes('--first-week') ? READING_SAMPLE.firstWeek : sizeOption === undefined ? READING_SAMPLE.weekly : Number(sizeOption);
    if (!Number.isInteger(size) || size < 0) {
      deps.stderr('--size takes a whole number.\n');
      return 1;
    }
    const outcome = await fillReadingQueue(langfuse, { now, size });
    if (!outcome.ok) {
      deps.stderr(`${outcome.message}\n`);
      return 1;
    }
    deps.stdout(`${outcome.asks} asks last week, ${outcome.alreadyQueued} already in the queue, ${outcome.added.length} added:\n`);
    for (const queued of outcome.added) deps.stdout(`  ${queued.reason.padEnd(22)} ${queued.traceId}\n`);
    return 0;
  }

  if (command === 'note') {
    const outcome = await readWeek(langfuse, now);
    if (!outcome.ok) {
      deps.stderr(`${outcome.message}\n`);
      return 1;
    }
    deps.stdout(weeklyNote(outcome.reading));
    return 0;
  }

  const lang = option(argv, '--lang') ?? null;
  const out = option(argv, '--out') ?? draftsFile(now);
  const outcome = await draftsFromLangfuse(langfuse, { now, lang, phrases: readPhraseSet().phrases });
  if (!outcome.ok) {
    deps.stderr(`${outcome.message}\n`);
    return 1;
  }
  writeJson(out, outcome.drafts);
  deps.stdout(
    `${outcome.drafts.length} draft(s) in ${out}` +
      (outcome.alreadyPhrases > 0 ? `, ${outcome.alreadyPhrases} already in the phrase set` : '') +
      '.\nSet lang, kind, expect (and signpost, view, role or typed where the kind needs them) and mustPass on each, then:\n' +
      `  npm run intent:reading -- add ${out}\n`,
  );
  return 0;
}

// Only when run as a script: a test imports `main` and calls it itself.
if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  void main(process.argv.slice(2))
    .catch((error: unknown) => {
      process.stderr.write(`${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
      return 1;
    })
    .then((code) => {
      process.exitCode = code;
    });
}
