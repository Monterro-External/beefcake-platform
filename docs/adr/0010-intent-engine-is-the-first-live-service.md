# 10. The intent engine is the first live external service

- Status: accepted
- Date: 2026-12-01
- Deciders: Per Hassle

## Context

Until now every integration was a deterministic fake writing to `outbox`, and
every call below a page was synchronous. The intent box (BCPRO-159) asks two
outside models on each pause in typing: a decision model (TypeSafe's Jev) and a
generative model (Grunden's). Its point is how those models behave, so a fake
cannot stand in for them in production. A fake is still needed for tests, CI and
everyday development.

The alternatives were a server action per pause in typing, or a route handler.
Server actions from one client run one at a time and cannot be aborted, so a
fast typist would wait behind answers to text that is already gone.

## Decision

- `createIntegrations()` gains `intent: IntentEngine`, with one call per model:
  decide and read. The deterministic fake in `src/integrations/intent/` is the
  default. The live clients run only when `INTENT_ENGINE=live` is set and both
  keys are present.
- The fake ranks intents by word overlap with each intent's name and
  when-sentence, and reads typed details only where they appear literally in the
  text. It can be told to be slow or unavailable. It does not write to `outbox`,
  because typed staff text is not a notification. The fake keeps its calls in
  memory so tests can assert on them.
- Asking happens in route handlers under `/app/intent/`. The client drops every
  answer but the newest and aborts the request it replaces. The server passes
  the request's abort signal on to the vendor. Confirming a task is a server
  action in `src/app/actions/`, like any other write.
- The one write in a route handler: `intent.confirmed` and `intent.dismissed`
  go to `POST /app/intent/usage` as a beacon, because a beacon sent while staff
  leave the page cannot call a server action.
- An ask whose first intent card has a typed detail answers twice on the one
  request, one JSON line each: the intent cards from the decision model at
  once, then the same cards with the typed details read and checked. Every
  other ask is one JSON body. The client shows each line and keeps the last.
- `src/domain/intents.ts` stays pure: it builds the questions and reads the
  answers. Repository lookups stay synchronous. Only the vendor call is async.
- Keys are secret parameters in the AppHost, held in the deployment's secret
  store, and never in the repo or in tenant settings. Pinned model versions are
  constants in code with no environment override, so a version change is a pull
  request with a fresh measurement run.
- A circuit breaker in the server process marks the engine unavailable after 3
  failures or timeouts in a row, for 60 seconds. While it is open, the route
  answers `{ available: false }` without calling the vendor. The client hides the
  intent box on that answer or on any failed request, says nothing, and asks
  again after 60 seconds. A request the client aborted because a newer one
  replaced it is not a failure: the client ignores it, and the server does not
  count it towards the breaker. A failure of the generative model alone leaves typed
  details empty.

- Every ask the engine was called for is logged to Langfuse as a trace, after
  the response (`after()`), never before it. A log that fails or is slow is
  dropped and never reaches the intent box. Before it leaves, our own mask
  replaces every looked-up member name with `[member]` and every email address,
  phone number and card id with `[email]`, `[phone]` and `[card]`; member ids,
  consequences and know answers are not sent at all. The trace's `userId` is
  the tenant id, so one tenant's traces can be deleted in one call. The staff
  user id, the intent, the field states and the model versions are metadata.
- Each answer carries its ask's trace id to the browser, and the usage event
  brings it back. The server then adds a categorical score `outcome`
  (confirmed, corrected or dismissed) to that trace, after the response and
  with a failed write dropped, as for the trace itself. The score's id is the
  trace id and the score name, so a repeated beacon writes once. The events in
  `events` are unchanged; the trace id is not stored there (BCPLA-106).
- The trace log is an interface (`TraceLog`) with an in-memory fake as the
  default. Langfuse is used whenever `LANGFUSE_BASE_URL`, `LANGFUSE_PUBLIC_KEY`
  and `LANGFUSE_SECRET_KEY` are all set, with the fake engine as well as the
  live one, over its public HTTP API with plain `fetch`, no SDK.
- The AppHost runs a self-hosted Langfuse v3 beside the site (web, worker,
  Postgres, ClickHouse, Redis, MinIO; UI on http://localhost:3300) and gives
  the site its three settings, so every local ask is logged with nothing to set
  up. Its org, project, keys and login come from Langfuse's headless init, all
  fixed local-only values. Tests, CI and plain `npm run dev` set none and keep
  the fake. v3, not v4: v4's events-only mode has no `GET /api/public/traces`.
- Traces are kept 30 days. `npm run jobs:intent-log-retention` deletes older
  ones nightly through the Langfuse API. It is the one job that awaits an
  outside service: the runner has `runAsyncJob()` for a fleet-wide `onceAsync`
  job, and the jobs that only touch the database stay synchronous (ADR-0006).
  `npm run jobs:intent-log-erase-tenant -- --tenant <id>`, run by hand, deletes
  every trace of a leaving tenant (`TraceLog.deleteTenantTraces()`).

## Consequences

"No external services" now means none by default. A test run, CI and
`npm run dev` send nothing outside the machine unless someone sets
`INTENT_ENGINE=live`.

Typed text is not in `outbox`, so "what did the engine get" is answered from the
fake's call log in tests and from Langfuse under the AppHost or in a live run,
not from the database. The local Langfuse stays on the machine.
Langfuse holds the masked text only, for 30 days; a failed log leaves no trace
anywhere. The retention job needs the same environment as the site: without the
Langfuse settings it runs against the fake and deletes nothing.

The breaker state is per server process. With more than one instance, each one
learns about an outage on its own, which costs at most 3 failed requests per
instance.

The fake shows that a card is built correctly, not that the models rank well.
That is measured against the live models on a fixed phrase set whenever a pinned
version, an intent's wording, a threshold or the list of intents changes:
`npm run intent:measure`, run by a person with their own keys before such a
change. Amended 2026-12-01 (BCPLA-101, built in BCPLA-115): it also runs once
a week on `develop` from its own scheduled workflow,
`.github/workflows/intent-measurement.yml`, the only CI job holding the vendor
and Langfuse keys and the only one that calls the live models. It never runs on
a pull request or a push, commits nothing and blocks nothing; a must-pass
phrase wrong or a drop against the last committed result opens or updates one
issue labelled `intent-measurement`, because a vendor can change a model behind
a pinned version name. Until the keys are repository secrets it measures the
fake and opens no issue. A **candidate version** is measured beside the
pinned one by a person with their own keys (built in BCPLA-114):
`npm run intent:measure -- --candidate decide=<version>` and/or
`--candidate read=<version>` asks for it in that run only and sets the result
beside the latest measurement of the pinned versions. Only the measurement can
build an engine that asks for a candidate (`createCandidateIntentEngine()`);
`createIntegrations()`, and so the intent box, has no option or setting for
one. A candidate's result is committed with "candidate" and both versions in
its file name and is never the result a later measurement compares with.
Switching stays a pull request that pins the new version with a fresh
measurement. No CI job measures a candidate version.
It asks through the intent box's own ask, logs each run to Langfuse as an
experiment, and the result file is committed under
`tests/intent-phrases/results/`, named by the day and the model versions.

The phrase set lives in the repo as plain data, and each measurement's result is
committed beside it. Langfuse holds copies of both for reading, never the
original, so leaving Langfuse loses no phrase and no result. A phrase taken from
real use is written into the repo within the 30 days its trace is kept, with
looked-up names put back as seed names, because the trace itself will be gone.
