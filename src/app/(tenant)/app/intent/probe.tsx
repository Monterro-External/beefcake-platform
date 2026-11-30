'use client';

/**
 * The typing half of the proof of concept. Asks after a 200 ms pause in typing,
 * as BCPRO-159 decides, and drops an answer that a later keystroke overtook.
 */

import { useEffect, useRef, useState } from 'react';
import {
  Badge,
  Button,
  Callout,
  Card,
  EmptyState,
  Field,
  Input,
  Meter,
  Select,
  StatTile,
  TD,
  TH,
  THead,
  TR,
  Table,
  type Tone,
} from '@/components/ui';
import type { FieldReading, FieldState, IntentAnswer, IntentReading, RankedIntent, TypedReading } from '@/domain/intents';

const PAUSE_MS = 200;
const TRACE_LENGTH = 12;

interface Classified {
  readonly text: string;
  readonly reading: IntentReading;
  readonly model: string;
  readonly elapsedMs: number;
  readonly inputTokens: number | null;
  readonly questionCount: number;
  readonly answers: Readonly<Record<string, IntentAnswer>>;
}

interface Typed {
  readonly text: string;
  readonly typed: readonly TypedReading[];
  readonly model: string;
  readonly extractMs: number;
  readonly verifyMs: number | null;
  readonly totalTokens: number | null;
}

interface Failure {
  readonly error: string;
  readonly hint?: string;
}

interface Thresholds {
  readonly filled: number;
  readonly suggested: number;
  readonly appear: number;
  readonly stay: number;
}

const STATE_TONE: Record<FieldState, Tone> = {
  skeleton: 'neutral',
  candidates: 'warn',
  suggested: 'info',
  filled: 'good',
};

function percent(probability: number): string {
  return `${(probability * 100).toFixed(1)}%`;
}

/** What a field looks like in each state, built from what Beefcake has today. */
function FieldControl({
  state,
  value,
  options,
  onPick,
}: {
  state: FieldState;
  value: string;
  /** Present for a fixed-choice field: every allowed value, most probable first. */
  options?: readonly string[];
  onPick: (value: string) => void;
}) {
  if (state === 'skeleton') {
    return <div className="h-9 animate-pulse rounded bg-line-soft" role="status" aria-label="Working it out" />;
  }
  if (state === 'candidates') {
    return (
      <div className="flex flex-wrap gap-2">
        {(options ?? [value]).slice(0, 3).map((option) => (
          <Button
            key={option}
            className="rounded-full"
            onClick={() => {
              onPick(option);
            }}
          >
            {option}
          </Button>
        ))}
      </div>
    );
  }
  const suggested = state === 'suggested';
  const tint = suggested ? 'border-accent-line bg-accent-soft' : undefined;
  return (
    <div className="flex gap-2">
      {options === undefined ? (
        <Input
          value={value}
          className={tint}
          onChange={(event) => {
            onPick(event.target.value);
          }}
        />
      ) : (
        <Select
          value={value}
          className={`w-full ${tint ?? ''}`}
          onChange={(event) => {
            onPick(event.target.value);
          }}
        >
          {options.map((option) => (
            <option key={option}>{option}</option>
          ))}
        </Select>
      )}
      {suggested && (
        <Button
          onClick={() => {
            onPick(value);
          }}
        >
          Accept
        </Button>
      )}
    </div>
  );
}

/**
 * The card the intent box would show for the first intent, filling itself in
 * from the two models' answers. A value staff pick or edit is pinned: it stays
 * filled whatever the models say next.
 */
function CardPreview({
  intent,
  fields,
  typed,
  typedPending,
}: {
  intent: RankedIntent;
  fields: readonly FieldReading[];
  typed: readonly TypedReading[] | null;
  typedPending: boolean;
}) {
  const [pinned, setPinned] = useState<Readonly<Record<string, string>>>({});
  const pin = (key: string) => (value: string) => {
    setPinned((before) => ({ ...before, [key]: value }));
  };

  const typedFields = intent.typed.map((id) => {
    const detail = typed?.find((each) => each.fieldId === id);
    const label = id === 'name' && intent.id !== 'register' ? 'Member' : (detail?.label ?? id);
    return { key: `typed.${id}`, label, state: detail?.state ?? 'skeleton', value: detail?.value ?? '', waiting: typedPending };
  });
  const all = [
    ...typedFields.map((field) => ({ ...field, options: undefined as readonly string[] | undefined })),
    ...fields.map((field) => ({
      key: `${field.intentId}.${field.fieldId}`,
      label: field.label,
      state: field.state,
      value: field.options[0]?.value ?? '',
      waiting: false,
      options: field.options.map((option) => option.value),
    })),
  ];
  const states = all.map((field) => (pinned[field.key] === undefined ? field.state : 'filled'));
  const ready = states.every((state) => state === 'filled');

  return (
    <Card
      title={intent.area}
      className="border-accent"
      footer={
        <div className="flex items-center justify-between gap-3">
          <span>Nothing is saved until you confirm. This card saves nothing at all.</span>
          <Button variant="primary" disabled={!ready}>
            {intent.job}
          </Button>
        </div>
      }
    >
      <h3 className="text-xl font-semibold tracking-tight">{intent.job}</h3>
      {all.length === 0 ? (
        <p className="mt-2 text-ink-muted">This intent has no fields in the proof of concept.</p>
      ) : (
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {all.map((field, index) => (
            <div key={field.key}>
              <div className="mb-1 flex items-center justify-between gap-2">
                <span className="text-xs font-medium uppercase tracking-wide text-ink-muted">{field.label}</span>
                <Badge tone={STATE_TONE[states[index] ?? 'skeleton']}>
                  {pinned[field.key] === undefined ? field.state : 'set by hand'}
                </Badge>
              </div>
              <FieldControl
                state={states[index] ?? 'skeleton'}
                value={pinned[field.key] ?? field.value}
                options={field.options}
                onPick={pin(field.key)}
              />
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

export function IntentProbe({
  model,
  thresholds,
  logged,
}: {
  model: string;
  thresholds: Thresholds;
  /** Whether every request is also saved to Langfuse. */
  logged: boolean;
}) {
  const [session] = useState(() => crypto.randomUUID());
  const [text, setText] = useState('');
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<Classified | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [trace, setTrace] = useState<readonly Classified[]>([]);
  const [typed, setTyped] = useState<Typed | null>(null);
  const [typedFailure, setTypedFailure] = useState<Failure | null>(null);
  const [typedPending, setTypedPending] = useState(false);
  const latest = useRef(0);

  useEffect(() => {
    const asked = text.trim();
    const ticket = ++latest.current;
    if (asked === '') return;

    const controller = new AbortController();
    const timer = setTimeout(() => {
      setPending(true);
      fetch('/app/intent/classify', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text: asked, session }),
        signal: controller.signal,
      })
        .then(async (response) => ({ ok: response.ok, body: (await response.json()) as unknown }))
        .then(({ ok, body }) => {
          if (ticket !== latest.current) return;
          setPending(false);
          if (ok) {
            const classified = body as Classified;
            setResult(classified);
            setFailure(null);
            setTrace((before) => [classified, ...before].slice(0, TRACE_LENGTH));
          } else {
            setFailure(body as Failure);
          }
        })
        .catch((error: unknown) => {
          if (ticket !== latest.current || (error instanceof Error && error.name === 'AbortError')) return;
          setPending(false);
          setFailure({ error: 'The request did not complete.' });
        });

      // Alongside, never before: Jev's answer must not wait for the slower model.
      setTypedPending(true);
      fetch('/app/intent/extract', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text: asked, session }),
        signal: controller.signal,
      })
        .then(async (response) => ({ ok: response.ok, body: (await response.json()) as unknown }))
        .then(({ ok, body }) => {
          if (ticket !== latest.current) return;
          setTypedPending(false);
          if (ok) {
            setTyped(body as Typed);
            setTypedFailure(null);
          } else {
            setTyped(null);
            setTypedFailure(body as Failure);
          }
        })
        .catch((error: unknown) => {
          if (ticket !== latest.current || (error instanceof Error && error.name === 'AbortError')) return;
          setTypedPending(false);
          setTypedFailure({ error: 'The request did not complete.' });
        });
    }, PAUSE_MS);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [text, session]);

  const reading = result?.reading ?? null;
  const first = reading?.intents[0];

  return (
    <div className="space-y-4">
      <Callout tone="neutral">
        What you type here is sent to TypeSafe&rsquo;s Jev ({model}) to be classified. Use the seeded names, not a
        real member&rsquo;s.
        {logged
          ? ' Every request and both models\u2019 answers are saved to Langfuse.'
          : ' Nothing is logged: set LANGFUSE_PUBLIC_KEY and LANGFUSE_SECRET_KEY to save requests to Langfuse.'}
      </Callout>

      <Field
        label="What do you want to do?"
        hint={`Asked ${PAUSE_MS} ms after you stop typing. Try: freeze anna 2 months injury.`}
      >
        <Input
          value={text}
          maxLength={200}
          autoFocus
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => {
            setText(event.target.value);
            if (event.target.value.trim() === '') {
              setPending(false);
              setResult(null);
              setFailure(null);
              setTyped(null);
              setTypedFailure(null);
              setTypedPending(false);
            }
          }}
        />
      </Field>

      {failure !== null && (
        <Callout tone="bad" title={failure.error}>
          {failure.hint ?? 'Nothing was classified.'}
        </Callout>
      )}

      {reading === null || result === null ? (
        <Card>
          <EmptyState
            title={pending ? 'Working it out' : 'Nothing typed yet'}
            hint="The intents, areas and fields appear here with their probabilities."
          />
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <StatTile
              label="Response time"
              value={`${result.elapsedMs} ms`}
              hint={pending ? 'Asking again' : `${result.questionCount} questions, ${result.inputTokens ?? '?'} tokens`}
            />
            <StatTile
              label="First intent"
              value={first === undefined ? 'None' : percent(first.probability)}
              hint={first?.job}
            />
            <StatTile label="Is it ours at all" value={percent(reading.ours)} hint="Its own yes/no question" />
            <StatTile label="Personal data" value={percent(reading.personalData)} hint="Would show the notice" />
          </div>

          {first?.shown === true ? (
            <CardPreview
              key={first.id}
              intent={first}
              fields={reading.fields}
              typed={typed?.typed ?? null}
              typedPending={typedPending}
            />
          ) : (
            <Card>
              <EmptyState
                title="No card would be shown"
                hint="No intent is probable enough, or the text is not something the intent box handles."
              />
            </Card>
          )}

          <div className="grid gap-4 lg:grid-cols-3">
            <Card title="Intents" className="lg:col-span-2">
              <Table>
                <THead>
                  <TR>
                    <TH>Intent</TH>
                    <TH>Area</TH>
                    <TH>Probability</TH>
                    <TH align="right" />
                    <TH>Card</TH>
                  </TR>
                </THead>
                <tbody>
                  {reading.intents.map((intent, index) => (
                    <TR key={intent.id}>
                      <TD className={index === 0 ? 'font-medium' : undefined}>{intent.job}</TD>
                      <TD className="text-ink-muted">{intent.area}</TD>
                      <TD className="w-1/3">
                        <Meter value={intent.probability} tone={intent.shown ? 'info' : 'neutral'} />
                      </TD>
                      <TD align="right" className="tabular-nums">
                        {percent(intent.probability)}
                      </TD>
                      <TD>
                        {intent.shown ? (
                          <Badge tone="info">{index === 0 ? 'First' : 'Shown'}</Badge>
                        ) : (
                          <span className="text-ink-muted">Not shown</span>
                        )}
                      </TD>
                    </TR>
                  ))}
                </tbody>
              </Table>
            </Card>

            <Card
              title="Areas"
              footer={`An area is the sum of its intents. A card appears at ${percent(thresholds.appear)} and stays until ${percent(thresholds.stay)}.`}
            >
              <Table>
                <tbody>
                  {reading.areas.map((area) => (
                    <TR key={area.value}>
                      <TD>{area.value}</TD>
                      <TD className="w-1/2">
                        <Meter value={area.probability} tone={area.probability >= thresholds.appear ? 'info' : 'neutral'} />
                      </TD>
                      <TD align="right" className="tabular-nums">
                        {percent(area.probability)}
                      </TD>
                    </TR>
                  ))}
                </tbody>
              </Table>
            </Card>
          </div>

          <Card
            title={first === undefined ? 'Fields' : `Fields of: ${first.job}`}
            footer={`Filled at ${percent(thresholds.filled)}, suggested from ${percent(thresholds.suggested)}, otherwise candidates. A field the text does not mention stays a skeleton.`}
          >
            {reading.fields.length === 0 ? (
              <EmptyState title="No fixed-choice fields" hint="This intent has nothing for the decision model to pick." />
            ) : (
              <Table>
                <THead>
                  <TR>
                    <TH>Field</TH>
                    <TH align="right">Mentioned</TH>
                    <TH>State</TH>
                    <TH>Options, most probable first</TH>
                  </TR>
                </THead>
                <tbody>
                  {reading.fields.map((field) => (
                    <TR key={`${field.intentId}.${field.fieldId}`}>
                      <TD className="font-medium">{field.label}</TD>
                      <TD align="right" className="tabular-nums">
                        {percent(field.mentioned)}
                      </TD>
                      <TD>
                        <Badge tone={STATE_TONE[field.state]}>{field.state}</Badge>
                      </TD>
                      <TD className="tabular-nums">
                        {field.options.map((option) => `${option.value} ${percent(option.probability)}`).join(' · ')}
                      </TD>
                    </TR>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>

          <Card
            title="Typed details"
            footer={
              typed === null
                ? 'A generative model reads these out of the text; Jev then judges each value.'
                : `Read out by ${typed.model} in ${typed.extractMs} ms, judged by Jev in ${typed.verifyMs ?? 0} ms. A value that is not in the text as typed is never more than suggested.`
            }
          >
            {typedFailure !== null ? (
              <Callout tone="warn" title={typedFailure.error}>
                {typedFailure.hint ?? 'The intents above do not depend on it.'}
              </Callout>
            ) : typed === null ? (
              <EmptyState title={typedPending ? 'Working it out' : 'Nothing read out yet'} />
            ) : (
              <Table>
                <THead>
                  <TR>
                    <TH>Field</TH>
                    <TH>Value read out</TH>
                    <TH>In the text</TH>
                    <TH align="right">Jev agrees</TH>
                    <TH>State</TH>
                  </TR>
                </THead>
                <tbody>
                  {typed.typed.map((detail) => (
                    <TR key={detail.fieldId}>
                      <TD className="font-medium">{detail.label}</TD>
                      <TD>{detail.value ?? <span className="text-ink-muted">Not stated</span>}</TD>
                      <TD>{detail.value === null ? '' : detail.inText ? 'Yes' : 'No'}</TD>
                      <TD align="right" className="tabular-nums">
                        {detail.probability === null ? '' : percent(detail.probability)}
                      </TD>
                      <TD>
                        <Badge tone={STATE_TONE[detail.state]}>{detail.state}</Badge>
                      </TD>
                    </TR>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card title="As you typed">
              <Table>
                <THead>
                  <TR>
                    <TH>Text</TH>
                    <TH>First intent</TH>
                    <TH align="right">Probability</TH>
                    <TH align="right">Time</TH>
                  </TR>
                </THead>
                <tbody>
                  {trace.map((entry, index) => (
                    <TR key={trace.length - index}>
                      <TD mono>{entry.text}</TD>
                      <TD>{entry.reading.intents[0]?.job ?? 'None'}</TD>
                      <TD align="right" className="tabular-nums">
                        {percent(entry.reading.intents[0]?.probability ?? 0)}
                      </TD>
                      <TD align="right" className="tabular-nums">
                        {entry.elapsedMs} ms
                      </TD>
                    </TR>
                  ))}
                </tbody>
              </Table>
            </Card>

            <Card title="Raw answers">
              <pre className="max-h-96 overflow-auto font-mono text-xs">{JSON.stringify(result.answers, null, 2)}</pre>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
