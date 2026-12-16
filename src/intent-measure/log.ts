/**
 * Where `npm run intent:measure` gets its Langfuse log from.
 *
 * The Langfuse client is BCPLA-98's, in `src/integrations/`; there is one
 * client, not two. `measureLog()` builds a `MeasureLog` (`./run`) on its
 * authenticated request (`createLangfuseRequest()`), so the measurement shares
 * the keys, the timeout and the never-throws rule with the log of an ask.
 *
 * An experiment item is one trace sent as OpenTelemetry spans, with the
 * experiment on every span and the dataset item on the root span, the way
 * Langfuse v4 links a trace to a dataset run. Langfuse v3, the one the AppHost
 * runs, ignores those attributes, so the trace is also linked to its run as a
 * dataset run item (`/api/public/dataset-run-items`), which both versions take.
 * Its name is `EXPERIMENT_TRACE`, not the name of an ask's trace, so the
 * retention job never deletes a measurement. The phrases are invented, so
 * nothing here is masked.
 *
 * Checked against the AppHost's Langfuse v3.227: the dataset, the traces, the
 * runs and their scores show under Datasets. Not yet against a v4.
 */

import { randomBytes } from 'node:crypto';
import { type IntentEnv, type LangfuseRequest, createLangfuseRequest, langfuseKeys } from '@/integrations';
import type { ExperimentItem, Logged, MeasureLog } from './run';

/** The name of every experiment item's trace. Never `intent.ask`: those are deleted after 30 days. */
export const EXPERIMENT_TRACE = 'intent.measure';
/** What Langfuse files the traces and their scores under. */
export const EXPERIMENT_ENVIRONMENT = 'measurement';

const INGESTION_VERSION = { 'x-langfuse-ingestion-version': '4' } as const;

/** The log for a measurement, or null when the environment lacks a Langfuse setting. */
export function measureLog(env: IntentEnv): MeasureLog | null {
  const keys = langfuseKeys(env);
  if (keys === null) return null;
  return createMeasureLog(
    createLangfuseRequest({
      ...keys,
      // Experiment spans are read by Langfuse v4's ingestion only.
      fetch: (url, init) => fetch(url, { ...init, headers: { ...(init.headers as Record<string, string>), ...INGESTION_VERSION } }),
    }),
  );
}

type Ids = (bytes: number) => string;

const randomHex: Ids = (bytes) => randomBytes(bytes).toString('hex');

/** The `MeasureLog` on a Langfuse request. A test hands in a request that answers in Langfuse's shape. */
export function createMeasureLog(request: LangfuseRequest, ids: Ids = randomHex): MeasureLog {
  const failed = (message: string): Logged<never> => ({ ok: false, message });

  return {
    async upsertDataset(dataset) {
      const created = await request('POST', '/api/public/v2/datasets', {
        name: dataset.name,
        description: dataset.description,
      });
      if (!created.ok) return failed(created.message);
      for (const item of dataset.items) {
        const upserted = await request('POST', '/api/public/dataset-items', { datasetName: dataset.name, ...item });
        if (!upserted.ok) return failed(upserted.message);
      }
      const read = await request('GET', `/api/public/v2/datasets/${encodeURIComponent(dataset.name)}`);
      if (!read.ok) return failed(read.message);
      const body = read.body;
      return typeof body === 'object' && body !== null && 'id' in body && typeof body.id === 'string'
        ? { ok: true, datasetId: body.id }
        : failed('Langfuse answered the dataset without an id.');
    },

    async logExperimentItem(item) {
      const traceId = ids(16);
      const sent = await request('POST', '/api/public/otel/v1/traces', experimentSpans(item, traceId, ids));
      if (!sent.ok) return failed(sent.message);
      // The run is the experiment's name plus the start of its id: every item of
      // a run carries the same one, and two runs with one name on one day stay apart.
      const linked = await request('POST', '/api/public/dataset-run-items', {
        runName: `${item.experiment.name} · ${item.experiment.id.slice(0, 8)}`,
        runDescription: item.experiment.description,
        metadata: item.experiment.metadata,
        datasetItemId: item.itemId,
        traceId,
      });
      return linked.ok ? { ok: true, traceId } : failed(linked.message);
    },

    async score(score) {
      const sent = await request('POST', '/api/public/scores', {
        traceId: score.traceId,
        name: score.name,
        value: score.value,
        dataType: 'NUMERIC',
        environment: EXPERIMENT_ENVIRONMENT,
      });
      return sent.ok ? { ok: true } : failed(sent.message);
    },
  };
}

interface Attribute {
  readonly key: string;
  readonly value:
    | { readonly stringValue: string }
    | { readonly arrayValue: { readonly values: readonly { readonly stringValue: string }[] } };
}

function text(key: string, value: string): Attribute {
  return { key, value: { stringValue: value } };
}

function json(key: string, value: unknown): Attribute {
  return text(key, typeof value === 'string' ? value : JSON.stringify(value));
}

/** OTLP wants nanoseconds since the epoch as a decimal string. */
function nanos(ms: number): string {
  return `${Math.round(ms)}000000`;
}

/**
 * The OTLP/JSON body of one experiment item: a root span with the ask's input
 * and output, and one generation per model call, laid end to end from the
 * start of the ask. Pure apart from the ids.
 */
export function experimentSpans(item: ExperimentItem, traceId: string, ids: Ids = randomHex): unknown {
  const { experiment } = item;
  const rootId = ids(8);
  const startedAtMs = item.startedAt.getTime();
  const shared: Attribute[] = [
    text('langfuse.experiment.id', experiment.id),
    text('langfuse.experiment.name', experiment.name),
    text('langfuse.experiment.dataset.id', experiment.datasetId),
    ...Object.entries(experiment.metadata).map(([key, value]) => text(`langfuse.experiment.metadata.${key}`, value)),
    text('langfuse.trace.name', EXPERIMENT_TRACE),
    text('langfuse.environment', EXPERIMENT_ENVIRONMENT),
    ...(item.tags.length === 0
      ? []
      : [{ key: 'langfuse.trace.tags', value: { arrayValue: { values: item.tags.map((tag) => ({ stringValue: tag })) } } }]),
  ];
  const failure = item.calls.find((call) => !call.ok);
  const statusOf = (call: (typeof item.calls)[number]): string =>
    call.status === undefined ? (call.reason ?? 'unavailable') : `${call.reason ?? 'unavailable'} (${call.status})`;

  const root = {
    traceId,
    spanId: rootId,
    name: EXPERIMENT_TRACE,
    kind: 2,
    startTimeUnixNano: nanos(startedAtMs),
    endTimeUnixNano: nanos(startedAtMs + item.elapsedMs),
    attributes: [
      ...shared,
      ...Object.entries(item.metadata).map(([key, value]) => text(`langfuse.trace.metadata.${key}`, value)),
      text('langfuse.experiment.item.id', item.itemId),
      text('langfuse.experiment.item.root_observation_id', rootId),
      json('langfuse.experiment.item.expected_output', item.expectedOutput),
      text('langfuse.experiment.description', experiment.description),
      text('langfuse.observation.type', 'span'),
      json('langfuse.trace.input', item.input),
      json('langfuse.trace.output', item.output),
      json('langfuse.observation.input', item.input),
      json('langfuse.observation.output', item.output),
    ],
    status: failure === undefined ? { code: 1 } : { code: 2, message: statusOf(failure) },
  };

  let at = startedAtMs;
  const generations = item.calls.map((call) => {
    const startMs = at;
    at += call.elapsedMs;
    return {
      traceId,
      spanId: ids(8),
      parentSpanId: rootId,
      name: call.model,
      kind: 3,
      startTimeUnixNano: nanos(startMs),
      endTimeUnixNano: nanos(at),
      attributes: [
        ...shared,
        text('langfuse.observation.type', 'generation'),
        text('langfuse.observation.model.name', call.version),
        ...(typeof call.tokens === 'number' ? [json('langfuse.observation.usage_details', { total: call.tokens })] : []),
        ...(call.ok
          ? []
          : [text('langfuse.observation.level', 'ERROR'), text('langfuse.observation.status_message', statusOf(call))]),
      ],
      status: call.ok ? { code: 1 } : { code: 2, message: statusOf(call) },
    };
  });

  return {
    resourceSpans: [
      {
        resource: { attributes: [text('service.name', 'beefcake-platform')] },
        scopeSpans: [{ scope: { name: 'intent' }, spans: [root, ...generations] }],
      },
    ],
  };
}
