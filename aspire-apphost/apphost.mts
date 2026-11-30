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

// ---------------------------------------------------------------------------
// Langfuse, self-hosted: where the intent box proof of concept keeps a log of
// what the models were asked and what they answered (BCPRO-159).
//
// Six containers, as in Langfuse's own docker-compose.yml (v4): the web app and
// its worker, plus Postgres, ClickHouse, Redis and S3-compatible storage. They
// reach each other by resource name on the AppHost's container network.
//
// Everything below is a local development value. The keys are created by
// Langfuse's headless initialisation, so the log works on first start with
// nothing to click: sign in at http://localhost:3300 with the user below.
// Langfuse's docs ask for 4 cores and 16 GB for the whole stack.
// ---------------------------------------------------------------------------

const LANGFUSE_PORT = 3300; // 3000 is the app's own
const LANGFUSE_URL = `http://localhost:${LANGFUSE_PORT}`;
const LANGFUSE_STORAGE_PORT = 9090; // the browser uploads media straight to storage
const LANGFUSE_TAG = '4';
const LANGFUSE_PUBLIC_KEY = 'pk-lf-beefcake-local';
const LANGFUSE_SECRET_KEY = 'sk-lf-beefcake-local';

const langfusePostgres = await grouped(
    builder
        .addContainer('langfuse-postgres', { image: 'docker.io/postgres', tag: '17' })
        .withEnvironment('POSTGRES_USER', 'postgres')
        .withEnvironment('POSTGRES_PASSWORD', 'postgres')
        .withEnvironment('POSTGRES_DB', 'postgres')
        .withEnvironment('TZ', 'UTC')
        .withEnvironment('PGTZ', 'UTC')
        .withVolume('/var/lib/postgresql/data', { name: `${PROJECT}-langfuse-postgres` })
        .withEndpoint({ name: 'tcp', targetPort: 5432 }),
);

const langfuseClickhouse = await grouped(
    builder
        .addContainer('langfuse-clickhouse', { image: 'docker.io/clickhouse/clickhouse-server', tag: '26.3.62.3' })
        .withEnvironment('CLICKHOUSE_DB', 'default')
        .withEnvironment('CLICKHOUSE_USER', 'clickhouse')
        .withEnvironment('CLICKHOUSE_PASSWORD', 'clickhouse')
        .withVolume('/var/lib/clickhouse', { name: `${PROJECT}-langfuse-clickhouse` })
        .withVolume('/var/log/clickhouse-server', { name: `${PROJECT}-langfuse-clickhouse-logs` })
        .withHttpEndpoint({ targetPort: 8123 })
        .withEndpoint({ name: 'native', targetPort: 9000 })
        .withHttpHealthCheck({ path: '/ping' }),
);

const langfuseRedis = await grouped(
    builder
        .addContainer('langfuse-redis', { image: 'docker.io/redis', tag: '7' })
        .withArgs(['--requirepass', 'myredissecret', '--maxmemory-policy', 'noeviction'])
        .withVolume('/data', { name: `${PROJECT}-langfuse-redis` })
        .withEndpoint({ name: 'tcp', targetPort: 6379 }),
);

// The bucket is a folder: created before the server starts, as upstream does.
const langfuseStorage = await grouped(
    builder
        .addContainer('langfuse-storage', { image: 'cgr.dev/chainguard/minio', tag: 'latest' })
        .withEntrypoint('sh')
        .withArgs(['-c', 'mkdir -p /data/langfuse && minio server --address ":9000" --console-address ":9001" /data'])
        .withEnvironment('MINIO_ROOT_USER', 'minio')
        .withEnvironment('MINIO_ROOT_PASSWORD', 'miniosecret')
        .withVolume('/data', { name: `${PROJECT}-langfuse-storage` })
        .withHttpEndpoint({ port: LANGFUSE_STORAGE_PORT, targetPort: 9000 })
        .withHttpHealthCheck({ path: '/minio/health/live' }),
);

/** What the web app and the worker share: where the four stores are. */
const withLangfuseStores = (container: ContainerResourcePromise): ContainerResourcePromise =>
    container
        .withEnvironment('NEXTAUTH_URL', LANGFUSE_URL)
        .withEnvironment('DATABASE_URL', 'postgresql://postgres:postgres@langfuse-postgres:5432/postgres')
        .withEnvironment('SALT', 'beefcake-local-salt')
        .withEnvironment('ENCRYPTION_KEY', '0'.repeat(64))
        .withEnvironment('TELEMETRY_ENABLED', 'false')
        .withEnvironment('CLICKHOUSE_MIGRATION_URL', 'clickhouse://langfuse-clickhouse:9000')
        .withEnvironment('CLICKHOUSE_URL', 'http://langfuse-clickhouse:8123')
        .withEnvironment('CLICKHOUSE_USER', 'clickhouse')
        .withEnvironment('CLICKHOUSE_PASSWORD', 'clickhouse')
        .withEnvironment('CLICKHOUSE_CLUSTER_ENABLED', 'false')
        .withEnvironment('REDIS_HOST', 'langfuse-redis')
        .withEnvironment('REDIS_PORT', '6379')
        .withEnvironment('REDIS_AUTH', 'myredissecret')
        .withEnvironment('LANGFUSE_S3_EVENT_UPLOAD_BUCKET', 'langfuse')
        .withEnvironment('LANGFUSE_S3_EVENT_UPLOAD_REGION', 'auto')
        .withEnvironment('LANGFUSE_S3_EVENT_UPLOAD_ACCESS_KEY_ID', 'minio')
        .withEnvironment('LANGFUSE_S3_EVENT_UPLOAD_SECRET_ACCESS_KEY', 'miniosecret')
        .withEnvironment('LANGFUSE_S3_EVENT_UPLOAD_ENDPOINT', 'http://langfuse-storage:9000')
        .withEnvironment('LANGFUSE_S3_EVENT_UPLOAD_FORCE_PATH_STYLE', 'true')
        .withEnvironment('LANGFUSE_S3_EVENT_UPLOAD_PREFIX', 'events/')
        .withEnvironment('LANGFUSE_S3_MEDIA_UPLOAD_BUCKET', 'langfuse')
        .withEnvironment('LANGFUSE_S3_MEDIA_UPLOAD_REGION', 'auto')
        .withEnvironment('LANGFUSE_S3_MEDIA_UPLOAD_ACCESS_KEY_ID', 'minio')
        .withEnvironment('LANGFUSE_S3_MEDIA_UPLOAD_SECRET_ACCESS_KEY', 'miniosecret')
        .withEnvironment('LANGFUSE_S3_MEDIA_UPLOAD_ENDPOINT', 'http://langfuse-storage:9000')
        .withEnvironment('LANGFUSE_S3_MEDIA_UPLOAD_FORCE_PATH_STYLE', 'true')
        .withEnvironment('LANGFUSE_S3_MEDIA_UPLOAD_PREFIX', 'media/')
        .withEnvironment('LANGFUSE_S3_BATCH_EXPORT_ENABLED', 'false')
        .withEnvironment('LANGFUSE_S3_BATCH_EXPORT_BUCKET', 'langfuse')
        .waitFor(langfusePostgres)
        .waitFor(langfuseClickhouse)
        .waitFor(langfuseRedis)
        .waitFor(langfuseStorage);

await grouped(
    withLangfuseStores(
        builder.addContainer('langfuse-worker', {
            image: 'docker.langfuse.com/langfuse/langfuse-worker',
            tag: LANGFUSE_TAG,
        }),
    ),
);

await grouped(
    withLangfuseStores(
        builder.addContainer('langfuse', { image: 'docker.langfuse.com/langfuse/langfuse', tag: LANGFUSE_TAG }),
    )
        .withEnvironment('NEXTAUTH_SECRET', 'beefcake-local-secret')
        // The browser talks to storage on the host; the server on the container network.
        .withEnvironment('LANGFUSE_S3_MEDIA_UPLOAD_ENDPOINT', `http://localhost:${LANGFUSE_STORAGE_PORT}`)
        .withEnvironment('LANGFUSE_S3_MEDIA_UPLOAD_INTERNAL_ENDPOINT', 'http://langfuse-storage:9000')
        .withEnvironment('LANGFUSE_INIT_ORG_ID', 'beefcake')
        .withEnvironment('LANGFUSE_INIT_ORG_NAME', 'Beefcake')
        .withEnvironment('LANGFUSE_INIT_PROJECT_ID', 'beefcake-platform')
        .withEnvironment('LANGFUSE_INIT_PROJECT_NAME', 'Beefcake platform')
        .withEnvironment('LANGFUSE_INIT_PROJECT_PUBLIC_KEY', LANGFUSE_PUBLIC_KEY)
        .withEnvironment('LANGFUSE_INIT_PROJECT_SECRET_KEY', LANGFUSE_SECRET_KEY)
        .withEnvironment('LANGFUSE_INIT_USER_EMAIL', 'dev@beefcake.local')
        .withEnvironment('LANGFUSE_INIT_USER_NAME', 'Beefcake developer')
        .withEnvironment('LANGFUSE_INIT_USER_PASSWORD', 'beefcake-local')
        .withHttpEndpoint({ port: LANGFUSE_PORT, targetPort: 3000 })
        .withHttpHealthCheck({ path: '/api/public/health' }),
);

// `npm run dev` at the repo root. The SQLite file stays at data/beefcake.db
// ($BEEFCAKE_DB), so run `npm run db:reset -- --scale small` first.
// No install on start: `npm install` rewrites package-lock.json; run `npm ci` yourself.
// Port 3000 is Playwright's baseURL, so local e2e runs reuse this server and
// land in its logs; CI has no AppHost and starts its own `npm run dev`.
// The app does not wait for Langfuse: a log that cannot be written must never
// stop the site from starting. Under the AppHost these three win over .env.local.
await builder
    .addNextJsApp('web', '..')
    .withNpm({ install: false })
    .withEnvironment('LANGFUSE_BASE_URL', LANGFUSE_URL)
    .withEnvironment('LANGFUSE_PUBLIC_KEY', LANGFUSE_PUBLIC_KEY)
    .withEnvironment('LANGFUSE_SECRET_KEY', LANGFUSE_SECRET_KEY)
    .withEndpointCallback('http', async (endpoint) => {
        await endpoint.port.set(3000);
        await endpoint.isProxied.set(false);
    })
    .withBrowserLogs();

await builder.build().run();
