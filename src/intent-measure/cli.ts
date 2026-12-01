/**
 * The intent eval (Spec BCPLA-85 "The eval"): the phrase set against the live
 * models, scored against the bar and logged to Langfuse as experiments.
 *
 *   INTENT_ENGINE=live TYPESAFE_API_KEY=... GRUNDEN_API_KEY=... npm run intent:measure
 *
 * Run by a person with their own keys, and in CI only by the weekly scheduled
 * workflow (`.github/workflows/intent-measurement.yml`, BCPLA-115); never by a
 * test. It
 * asks through the intent box's own ask against the seeded database
 * (`npm run db:reset -- --scale small` first), writes the result file and its
 * summary under tests/intent-phrases/results/, and exits non-zero when a
 * language misses the bar or a must-pass phrase is wrong in any run
 * (BCPLA-102). Each measurement is compared with the latest result there.
 *
 *   npm run intent:measure -- --fake
 *
 * runs the same runner against the deterministic fake engine, with no keys and
 * nothing sent, so the runner itself can be checked; it writes to
 * data/intent-measure-fake/ so it is never compared with a live measurement.
 *
 *   npm run intent:measure -- --without-something-else
 *
 * measures the intent catalogue without Something else (BCPLA-109, ADR-0011),
 * labelled so: Something else stays only if it lowers wrong intent cards
 * without lowering right ones.
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { closeConnection, connection } from '@/db/client';
import { adminScope, tenantScope } from '@/db/repositories/scope';
import * as tenantsRepo from '@/db/repositories/tenants';
import { type PlainDate, assertPlainDate } from '@/domain/dates';
import { type CatalogueEntry, INTENT_CATALOGUE, SOMETHING_ELSE } from '@/domain/intent-catalogue';
import { type ModelVersions, type Phrase, type PreviousMeasurement, INTENT_BAR, resultFileName } from '@/domain/intent-evals';
import {
  type IntentEngine,
  type IntentEnv,
  createFakeIntentEngine,
  createLiveIntentEngine,
  intentModelPrices,
  liveIntentKeys,
} from '@/integrations';
import { seededToday } from '@/export/signals';
import { measuredAsk } from './ask';
import { measureLog } from './log';
import { type MeasureLog, type MeasuredAsk, measurementSummary, mustPassCount, mustPassLine, runMeasurement } from './run';

export const PHRASES_FILE = 'tests/intent-phrases/phrases.json';
export const RESULTS_DIR = 'tests/intent-phrases/results';
export const WITHOUT_SOMETHING_ELSE_LABEL = 'without Something else';
/** Where a measurement of the fake goes by default: never beside the committed results it would be compared with. */
export const FAKE_RESULTS_DIR = 'data/intent-measure-fake';

const HELP = `
Measure the intent engine on the phrase set, against the live models.

  INTENT_ENGINE=live TYPESAFE_API_KEY=... GRUNDEN_API_KEY=... npm run intent:measure [-- options]

  --runs N         Runs of the whole phrase set. Default ${INTENT_BAR.runs}; the bar needs ${INTENT_BAR.runs}.
  --label TEXT     The change being measured, such as "Show wording". Goes in
                   the experiment names and the result file name.
  --tenant NAME    The seeded tenant that asks. Default: Puls Träning.
  --out DIR        Where the result file and its summary go. Default: ${RESULTS_DIR}
  --no-langfuse    Measure without logging to Langfuse. Not a measurement for a
                   pull request: the experiments are how runs are compared.
  --without-something-else
                   Let the decision model choose without the catalogue's
                   Something else, to compare with a measurement with it.
                   Labelled "${WITHOUT_SOMETHING_ELSE_LABEL}" unless --label says otherwise.
  --fake           Measure the deterministic fake engine instead: no keys, no
                   Langfuse, nothing sent. Tests the runner, not the models.
                   Writes to ${FAKE_RESULTS_DIR} unless --out says otherwise.

Needs a seeded database (npm run db:reset -- --scale small) and, unless
--no-langfuse, the Langfuse keys. Three runs cost a few hundred decision-model
requests and a few dozen generative-model requests. Commit the result file and
quote its summary in the pull request.

Each measurement is compared with the latest result in the results folder:
regressions, new unstable phrases and phrases added, and each model's p50 and
p95 time and cost per 1,000 asks beside the last one's (INTENT_MODEL_PRICES in
src/integrations/intent/live-engine.ts; reported, not held to a bar). It exits non-zero when a
language misses the bar or a must-pass phrase is wrong in any run, and names
the phrase.
`;

export interface CliArgs {
  readonly runs: number;
  readonly label: string;
  readonly tenant: string;
  readonly out: string;
  readonly langfuse: boolean;
  /** Measure the deterministic fake: no keys, no Langfuse, nothing sent. */
  readonly fake: boolean;
  /** Measure the catalogue without Something else, to compare with a measurement with it (BCPLA-109). */
  readonly withoutSomethingElse: boolean;
  readonly help: boolean;
}

export function parseArgs(argv: readonly string[]): CliArgs | { readonly error: string } {
  let runs: number = INTENT_BAR.runs;
  let label = '';
  let tenant = 'Puls Träning';
  let out: string | undefined;
  let langfuse = true;
  let fake = false;
  let withoutSomethingElse = false;
  let help = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const value = (): string | undefined => {
      i += 1;
      return argv[i];
    };
    if (arg === '--help') help = true;
    else if (arg === '--no-langfuse') langfuse = false;
    else if (arg === '--fake') {
      fake = true;
      langfuse = false;
    }
    else if (arg === '--without-something-else') withoutSomethingElse = true;
    else if (arg === '--runs') {
      runs = Number(value());
      if (!Number.isInteger(runs) || runs < 1) return { error: '--runs takes a whole number, 1 or more.' };
    } else if (arg === '--label') label = value() ?? '';
    else if (arg === '--tenant') tenant = value() ?? '';
    else if (arg === '--out') out = value() ?? '';
    else return { error: `Unknown option ${arg ?? ''}.` };
  }
  if (tenant === '' || out === '') return { error: '--tenant and --out take a value.' };
  return {
    runs,
    // A measurement without Something else is told apart by its name, file and experiments included.
    label: label === '' && withoutSomethingElse ? WITHOUT_SOMETHING_ELSE_LABEL : label,
    tenant,
    out: out ?? (fake ? FAKE_RESULTS_DIR : RESULTS_DIR),
    langfuse,
    fake,
    withoutSomethingElse,
    help,
  };
}

/** What `main` reaches outside the process through. Tests pass their own; the defaults are the real ones. */
export interface CliDeps {
  readonly env: IntentEnv;
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
  /** The live engine for the keys. Only called once the environment asks for it. */
  readonly engine: (keys: NonNullable<ReturnType<typeof liveIntentKeys>>) => IntentEngine;
  /** The Langfuse log for the environment, or null when it has none. */
  readonly log: (env: IntentEnv) => MeasureLog | null;
  /** The ask against the seeded database, or why there is none. */
  readonly ask: (
    engine: IntentEngine,
    tenant: string,
    catalogue?: readonly CatalogueEntry[],
  ) => { readonly ask: MeasuredAsk } | { readonly error: string };
  readonly today: () => PlainDate;
  readonly pause: () => Promise<void>;
  /** The deterministic fake engine, for --fake. */
  readonly fake?: () => IntentEngine;
}

/** The generative model allows 60 requests a minute per key by default. */
const READ_PAUSE_MS = 1100;

function seededAsk(
  engine: IntentEngine,
  tenantName: string,
  catalogue?: readonly CatalogueEntry[],
): { readonly ask: MeasuredAsk } | { readonly error: string } {
  const { db } = connection();
  const tenant = tenantsRepo.listTenants(adminScope({ db })).find((each) => each.name === tenantName);
  if (tenant === undefined) {
    return { error: `No tenant named "${tenantName}" in the database. Seed it first: npm run db:reset -- --scale small` };
  }
  const scope = tenantScope(tenant.id, { db });
  if (!tenantsRepo.getSettings(scope).flags.intent_box) {
    return { error: `The intent box is off for ${tenantName}, so nothing would be asked. Pick a tenant that has it on.` };
  }
  return { ask: measuredAsk({ scope, engine, today: seededToday(db), ...(catalogue === undefined ? {} : { catalogue }) }) };
}

export const DEFAULT_DEPS: CliDeps = {
  env: process.env,
  stdout: (text) => void process.stdout.write(text),
  stderr: (text) => void process.stderr.write(text),
  engine: (keys) => createLiveIntentEngine(keys),
  log: measureLog,
  ask: seededAsk,
  today: () => assertPlainDate(new Date().toISOString().slice(0, 10)),
  pause: () => new Promise((resolve) => setTimeout(resolve, READ_PAUSE_MS)),
};

/**
 * The latest measurement in `dir`, by its day and then its file name, to compare
 * with. Anything that is not a measurement, such as the proof of concept's
 * results, is passed over. Null when there is none.
 */
export function latestMeasurement(dir: string): PreviousMeasurement | null {
  if (!existsSync(dir)) return null;
  let latest: (PreviousMeasurement & { readonly day: string }) | null = null;
  for (const file of readdirSync(dir).filter((name) => name.endsWith('.json')).sort()) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(join(dir, file), 'utf8'));
    } catch {
      continue;
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) continue;
    const { day, results, speed } = parsed as { day?: unknown; results?: unknown; speed?: unknown };
    if (typeof day !== 'string' || !Array.isArray(results)) continue;
    if (latest === null || day >= latest.day) {
      latest = {
        day,
        file,
        results: results as PreviousMeasurement['results'],
        ...(Array.isArray(speed) ? { speed: speed as NonNullable<PreviousMeasurement['speed']> } : {}),
      };
    }
  }
  if (latest === null) return null;
  const { day: _day, ...previous } = latest;
  return previous;
}

/** 0 when every language meets the bar and every must-pass phrase is right, 2 when not, 1 when nothing was measured. */
export async function main(argv: readonly string[], deps: CliDeps = DEFAULT_DEPS): Promise<number> {
  const args = parseArgs(argv);
  if ('error' in args) {
    deps.stderr(`${args.error}\n${HELP}`);
    return 1;
  }
  if (args.help) {
    deps.stdout(HELP);
    return 0;
  }

  // Before anything else: without a deliberate INTENT_ENGINE=live and both keys nothing is opened or sent.
  const keys = args.fake ? null : liveIntentKeys(deps.env);
  if (!args.fake && keys === null) {
    deps.stderr(
      'intent:measure measures the live models and there is no fake to measure. ' +
        'Set INTENT_ENGINE=live with your own TYPESAFE_API_KEY and GRUNDEN_API_KEY and run it again. Nothing was sent.\n',
    );
    return 1;
  }
  const log = args.langfuse ? deps.log(deps.env) : null;
  if (args.langfuse && log === null) {
    deps.stderr(
      'No Langfuse to log the experiments to. Set LANGFUSE_PUBLIC_KEY, LANGFUSE_SECRET_KEY and LANGFUSE_BASE_URL, ' +
        'or pass --no-langfuse for a run that is not a measurement for a pull request. Nothing was sent.\n',
    );
    return 1;
  }

  const engine = keys === null ? (deps.fake ?? createFakeIntentEngine)() : deps.engine(keys);
  const versions: ModelVersions = engine.versions;
  const day = deps.today();
  const fileName = resultFileName(day, versions, args.label);
  const file = join(args.out, fileName);
  if (existsSync(file)) {
    deps.stderr(`${file} exists and a committed measurement is never overwritten. Name this one with --label. Nothing was sent.\n`);
    return 1;
  }

  const asking = args.withoutSomethingElse
    ? deps.ask(engine, args.tenant, INTENT_CATALOGUE.filter((entry) => entry.id !== SOMETHING_ELSE.id))
    : deps.ask(engine, args.tenant);
  if ('error' in asking) {
    deps.stderr(`${asking.error}\n`);
    return 1;
  }
  const phrases = (JSON.parse(readFileSync(PHRASES_FILE, 'utf8')) as { phrases: Phrase[] }).phrases;
  const previous = latestMeasurement(args.out);

  const measurement = await runMeasurement({
    phrases,
    runs: args.runs,
    ask: asking.ask,
    log,
    versions,
    day,
    label: args.label,
    pause: deps.pause,
    previous,
    prices: intentModelPrices(versions),
    onProgress: (done, total) => deps.stdout(`\r${done}/${total}`),
  });

  mkdirSync(args.out, { recursive: true });
  writeFileSync(file, `${JSON.stringify(measurement, null, 1)}\n`);
  const summary = measurementSummary(measurement, fileName);
  const summaryFile = file.replace(/\.json$/, '.md');
  writeFileSync(summaryFile, summary);
  deps.stdout(`\n\n${summary}\nWrote ${file} and ${summaryFile}. Commit both and quote the summary in the pull request.\n`);
  const { failures } = measurement.mustPass;
  if (failures.length > 0) {
    deps.stderr(`${mustPassCount(failures.length)} wrong:\n${failures.map((failure) => `  ${mustPassLine(failure)}\n`).join('')}`);
  }
  return measurement.passes ? 0 : 2;
}

// Only when run as a script: a test imports `main` and calls it itself.
if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  void main(process.argv.slice(2))
    .catch((error: unknown) => {
      process.stderr.write(`${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
      return 1;
    })
    .then((code) => {
      closeConnection();
      process.exitCode = code;
    });
}
