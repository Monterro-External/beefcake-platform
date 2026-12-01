// Aspire TypeScript AppHost
// For more information, see: https://aspire.dev

import { connect } from 'node:net';

import { createBuilder, HealthStatus, type ContainerResourcePromise } from './.aspire/modules/aspire.mjs';

const PROJECT = 'beefcake-platform';

/**
 * Labels a container as part of this project, so Docker Desktop and
 * `docker compose ls` show every container from this AppHost in one group.
 * Wrap each `addContainer()` (or container integration) in it.
 */
export const grouped = (container: ContainerResourcePromise): ContainerResourcePromise =>
    container.withContainerRuntimeArgs(['--label', `com.docker.compose.project=${PROJECT}`]);

const builder = await createBuilder();

// Langfuse, self-hosted (ADR-0010): every ask of the intent box is logged here,
// masked, with the fake engine as well as the live one. Six containers, as in
// Langfuse's own docker-compose.yml for v3: the web app and its worker, plus
// Postgres, ClickHouse, Redis and MinIO. They reach each other by resource name
// on the AppHost's container network, and keep their data in named volumes, so
// traces survive a restart. Langfuse asks for 4 cores and 16 GB for the stack.
//
// Local only: every password, key and secret below is a fixed development
// value, never used anywhere else. Headless initialisation creates the
// organisation, the project with its two keys and the login on first start,
// so there is nothing to click: sign in at http://localhost:3300 as
// dev@beefcake.local / beefcake-local.
const LANGFUSE_PORT = 3300; // 3000 is the site's own
const LANGFUSE_URL = `http://localhost:${LANGFUSE_PORT}`;
// v3, not v4: v4's events-only mode drops `GET /api/public/traces`, which the
// retention and erase jobs list traces with.
const LANGFUSE_TAG = '3.227.1';
const LANGFUSE_PUBLIC_KEY = 'pk-lf-beefcake-local';
const LANGFUSE_SECRET_KEY = 'sk-lf-beefcake-local';
const volume = (store: string): { name: string } => ({ name: `beefcake-langfuse-${store}` });

const langfusePostgres = await grouped(
    builder
        .addContainer('langfuse-postgres', { image: 'docker.io/postgres', tag: '17.7' })
        .withEnvironment('POSTGRES_USER', 'postgres')
        .withEnvironment('POSTGRES_PASSWORD', 'postgres')
        .withEnvironment('POSTGRES_DB', 'postgres')
        .withEnvironment('TZ', 'UTC')
        .withEnvironment('PGTZ', 'UTC')
        .withVolume('/var/lib/postgresql/data', volume('postgres'))
        .withEndpoint({ name: 'tcp', targetPort: 5432 }),
);

/**
 * Postgres answers the protocol only once it accepts connections: during its
 * first start the image runs a temporary server that listens on no TCP port.
 * A bare TCP connect is not enough, because the AppHost's proxy accepts it
 * before Postgres listens. So the check sends an SSLRequest and waits for the
 * one-byte answer ('S' or 'N'), as `pg_isready` does in upstream's compose
 * file. Without it, Langfuse can run its migrations too early and exit.
 */
const postgresAnswers = (host: string, port: number): Promise<boolean> =>
    new Promise((resolve) => {
        const socket = connect({ host, port });
        const done = (ready: boolean): void => {
            socket.destroy();
            resolve(ready);
        };
        socket.setTimeout(2000, () => done(false));
        socket.once('error', () => done(false));
        socket.once('close', () => done(false));
        socket.once('connect', () => {
            const sslRequest = Buffer.alloc(8);
            sslRequest.writeInt32BE(8, 0);
            sslRequest.writeInt32BE(80877103, 4);
            socket.write(sslRequest);
        });
        socket.once('data', (answer) => done(answer[0] === 0x53 || answer[0] === 0x4e));
    });

const langfusePostgresEndpoint = await langfusePostgres.getEndpoint('tcp');
await builder.addHealthCheck('langfuse-postgres-ready', async () => {
    if (!(await langfusePostgresEndpoint.isAllocated())) {
        return { status: HealthStatus.Unhealthy, description: 'Postgres has no port yet.' };
    }
    const ready = await postgresAnswers(await langfusePostgresEndpoint.host(), await langfusePostgresEndpoint.port());
    return ready
        ? { status: HealthStatus.Healthy }
        : { status: HealthStatus.Unhealthy, description: 'Postgres does not accept connections yet.' };
});
await langfusePostgres.withHealthCheck('langfuse-postgres-ready');

const langfuseClickhouse = await grouped(
    builder
        .addContainer('langfuse-clickhouse', { image: 'docker.io/clickhouse/clickhouse-server', tag: '26.3.62.3' })
        .withEnvironment('CLICKHOUSE_DB', 'default')
        .withEnvironment('CLICKHOUSE_USER', 'clickhouse')
        .withEnvironment('CLICKHOUSE_PASSWORD', 'clickhouse')
        .withVolume('/var/lib/clickhouse', volume('clickhouse'))
        .withVolume('/var/log/clickhouse-server', volume('clickhouse-logs'))
        .withHttpEndpoint({ targetPort: 8123 })
        .withHttpHealthCheck({ path: '/ping' }),
);

const langfuseRedis = await grouped(
    builder
        .addContainer('langfuse-redis', { image: 'docker.io/redis', tag: '7.4.7' })
        .withArgs(['--requirepass', 'beefcake-local', '--maxmemory-policy', 'noeviction'])
        .withVolume('/data', volume('redis'))
        .withEndpoint({ name: 'tcp', targetPort: 6379 }),
);

// Chainguard publishes MinIO only as `latest`, so it is pinned by digest. The
// bucket is a folder, created before the server starts, as upstream does.
const langfuseMinio = await grouped(
    builder
        .addContainer('langfuse-minio', {
            image: 'cgr.dev/chainguard/minio',
            tag: 'latest@sha256:fdbc0d5b977a24ad86a8525f49c6bec64fe869742f92b9009957e67f80729ae4',
        })
        .withEntrypoint('sh')
        .withArgs(['-c', 'mkdir -p /data/langfuse && minio server --address ":9000" --console-address ":9001" /data'])
        .withEnvironment('MINIO_ROOT_USER', 'minio')
        .withEnvironment('MINIO_ROOT_PASSWORD', 'beefcake-local')
        .withVolume('/data', volume('minio'))
        .withHttpEndpoint({ targetPort: 9000 })
        .withHttpHealthCheck({ path: '/minio/health/live' }),
);

/** What the Langfuse web app and its worker share: where the four stores are, and the local secrets. */
const withLangfuseStores = (container: ContainerResourcePromise): ContainerResourcePromise => {
    const s3 = (use: 'EVENT' | 'MEDIA', prefix: string): Record<string, string> => ({
        [`LANGFUSE_S3_${use}_UPLOAD_BUCKET`]: 'langfuse',
        [`LANGFUSE_S3_${use}_UPLOAD_REGION`]: 'auto',
        [`LANGFUSE_S3_${use}_UPLOAD_ACCESS_KEY_ID`]: 'minio',
        [`LANGFUSE_S3_${use}_UPLOAD_SECRET_ACCESS_KEY`]: 'beefcake-local',
        [`LANGFUSE_S3_${use}_UPLOAD_ENDPOINT`]: 'http://langfuse-minio:9000',
        [`LANGFUSE_S3_${use}_UPLOAD_FORCE_PATH_STYLE`]: 'true',
        [`LANGFUSE_S3_${use}_UPLOAD_PREFIX`]: prefix,
    });
    const env: Record<string, string> = {
        NEXTAUTH_URL: LANGFUSE_URL,
        DATABASE_URL: 'postgresql://postgres:postgres@langfuse-postgres:5432/postgres',
        SALT: 'beefcake-local-salt',
        ENCRYPTION_KEY: 'beefcafe'.repeat(8), // 64 hex characters
        TELEMETRY_ENABLED: 'false',
        CLICKHOUSE_MIGRATION_URL: 'clickhouse://langfuse-clickhouse:9000',
        CLICKHOUSE_URL: 'http://langfuse-clickhouse:8123',
        CLICKHOUSE_USER: 'clickhouse',
        CLICKHOUSE_PASSWORD: 'clickhouse',
        CLICKHOUSE_CLUSTER_ENABLED: 'false',
        REDIS_HOST: 'langfuse-redis',
        REDIS_PORT: '6379',
        REDIS_AUTH: 'beefcake-local',
        ...s3('EVENT', 'events/'),
        ...s3('MEDIA', 'media/'),
        LANGFUSE_S3_BATCH_EXPORT_ENABLED: 'false',
    };
    let configured = container;
    for (const [name, value] of Object.entries(env)) configured = configured.withEnvironment(name, value);
    return configured
        .waitFor(langfusePostgres)
        .waitFor(langfuseClickhouse)
        .waitFor(langfuseRedis)
        .waitFor(langfuseMinio);
};

await grouped(
    withLangfuseStores(
        builder.addContainer('langfuse-worker', { image: 'docker.io/langfuse/langfuse-worker', tag: LANGFUSE_TAG }),
    )
        .withHttpEndpoint({ targetPort: 3030 })
        .withHttpHealthCheck({ path: '/api/health' }),
);

const langfuse = await grouped(
    withLangfuseStores(builder.addContainer('langfuse', { image: 'docker.io/langfuse/langfuse', tag: LANGFUSE_TAG }))
        .withEnvironment('NEXTAUTH_SECRET', 'beefcake-local-secret')
        .withEnvironment('LANGFUSE_INIT_ORG_ID', 'beefcake')
        .withEnvironment('LANGFUSE_INIT_ORG_NAME', 'Beefcake')
        .withEnvironment('LANGFUSE_INIT_PROJECT_ID', 'beefcake-platform')
        .withEnvironment('LANGFUSE_INIT_PROJECT_NAME', 'Beefcake platform')
        .withEnvironment('LANGFUSE_INIT_PROJECT_PUBLIC_KEY', LANGFUSE_PUBLIC_KEY)
        .withEnvironment('LANGFUSE_INIT_PROJECT_SECRET_KEY', LANGFUSE_SECRET_KEY)
        .withEnvironment('LANGFUSE_INIT_USER_EMAIL', 'dev@beefcake.local')
        .withEnvironment('LANGFUSE_INIT_USER_NAME', 'Beefcake developer')
        .withEnvironment('LANGFUSE_INIT_USER_PASSWORD', 'beefcake-local')
        .withHttpEndpoint({ port: LANGFUSE_PORT, targetPort: 3000, isProxied: false })
        .withHttpHealthCheck({ path: '/api/public/health' }),
);

// `npm run dev` at the repo root. The SQLite file stays at data/beefcake.db
// ($BEEFCAKE_DB), so run `npm run db:reset -- --scale small` first.
// No install on start: `npm install` rewrites package-lock.json; run `npm ci` yourself.
// Port 3000 is the site's; e2e runs start their own server on :3100 with
// Langfuse blanked, so they never log here. CI has no AppHost.
// The site starts once Langfuse is healthy and logs every ask to it.
const web = builder
    .addNextJsApp('web', '..')
    .withNpm({ install: false })
    .withEndpointCallback('http', async (endpoint) => {
        await endpoint.port.set(3000);
        await endpoint.isProxied.set(false);
    })
    .withEnvironment('LANGFUSE_BASE_URL', LANGFUSE_URL)
    .withEnvironment('LANGFUSE_PUBLIC_KEY', LANGFUSE_PUBLIC_KEY)
    .withEnvironment('LANGFUSE_SECRET_KEY', LANGFUSE_SECRET_KEY)
    .waitFor(langfuse)
    .withBrowserLogs();

// The intent engine (ADR-0010). By default the site runs the deterministic fake
// and nothing leaves the machine. `INTENT_ENGINE=live npm run aspire:start`
// selects TypeSafe's Jev and Grunden's model: the two keys are secret
// parameters, asked for in the dashboard once and kept in the AppHost's user
// secrets, or set as `Parameters__typesafe-api-key` / `Parameters__grunden-api-key`.
// A deployment gives them from its secret store. They are never in the repo,
// and the model versions are not settings at all (`src/integrations/intent/live-engine.ts`).
// Either way the asks are logged to the local Langfuse above. A deployment gives
// its own Langfuse's three settings, to the site and to the nightly
// `npm run jobs:intent-log-retention`, wherever the scheduler runs it.
if (process.env.INTENT_ENGINE === 'live') {
    await web
        .withEnvironment('INTENT_ENGINE', 'live')
        .withEnvironment('TYPESAFE_API_KEY', builder.addParameter('typesafe-api-key', { secret: true }))
        .withEnvironment('GRUNDEN_API_KEY', builder.addParameter('grunden-api-key', { secret: true }));
} else {
    await web.withEnvironment('INTENT_ENGINE', 'fake');
}

await builder.build().run();
