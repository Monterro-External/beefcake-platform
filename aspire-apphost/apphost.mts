// Aspire TypeScript AppHost
// For more information, see: https://aspire.dev

import { createBuilder, type ContainerResourcePromise } from './.aspire/modules/aspire.mjs';

const PROJECT = 'beefcake-platform';

/**
 * Labels a container as part of this project, so Docker Desktop and
 * `docker compose ls` show every container from this AppHost in one group.
 * Wrap each `addContainer()` (or container integration) in it.
 */
export const grouped = (container: ContainerResourcePromise): ContainerResourcePromise =>
    container.withContainerRuntimeArgs(['--label', `com.docker.compose.project=${PROJECT}`]);

const builder = await createBuilder();

// `npm run dev` at the repo root. The SQLite file stays at data/beefcake.db
// ($BEEFCAKE_DB), so run `npm run db:reset -- --scale small` first.
// No install on start: `npm install` rewrites package-lock.json; run `npm ci` yourself.
// Port 3000 is Playwright's baseURL, so local e2e runs reuse this server and
// land in its logs; CI has no AppHost and starts its own `npm run dev`.
const web = builder
    .addNextJsApp('web', '..')
    .withNpm({ install: false })
    .withEndpointCallback('http', async (endpoint) => {
        await endpoint.port.set(3000);
        await endpoint.isProxied.set(false);
    })
    .withBrowserLogs();

// The intent engine (ADR-0010). By default the site runs the deterministic fake
// and nothing leaves the machine. `INTENT_ENGINE=live npm run aspire:start`
// selects TypeSafe's Jev and Grunden's model: the two keys are secret
// parameters, asked for in the dashboard once and kept in the AppHost's user
// secrets, or set as `Parameters__typesafe-api-key` / `Parameters__grunden-api-key`.
// A deployment gives them from its secret store. They are never in the repo,
// and the model versions are not settings at all (`src/integrations/intent/live-engine.ts`).
//
// With the live engine every ask is also logged to Langfuse, masked, after the
// response. The project's address and its two keys are parameters too
// (`langfuse-base-url`, `langfuse-public-key`, `langfuse-secret-key`); Langfuse
// itself is not started here. The same three settings must reach the nightly
// `npm run jobs:intent-log-retention`, wherever the scheduler runs it.
if (process.env.INTENT_ENGINE === 'live') {
    await web
        .withEnvironment('INTENT_ENGINE', 'live')
        .withEnvironment('TYPESAFE_API_KEY', builder.addParameter('typesafe-api-key', { secret: true }))
        .withEnvironment('GRUNDEN_API_KEY', builder.addParameter('grunden-api-key', { secret: true }))
        .withEnvironment('LANGFUSE_BASE_URL', builder.addParameter('langfuse-base-url', { secret: false }))
        .withEnvironment('LANGFUSE_PUBLIC_KEY', builder.addParameter('langfuse-public-key', { secret: true }))
        .withEnvironment('LANGFUSE_SECRET_KEY', builder.addParameter('langfuse-secret-key', { secret: true }));
} else {
    await web.withEnvironment('INTENT_ENGINE', 'fake');
}

await builder.build().run();
