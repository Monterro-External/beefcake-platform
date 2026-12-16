// Plain JavaScript on purpose: `next start` loads this file at runtime, and a
// .ts config would need the `typescript` package in the production image.
import { hostname } from 'node:os';

/** @type {import('next').NextConfig} */
const config = {
  // The e2e server builds into its own folder (playwright.config.ts): sharing
  // .next with a running `npm run dev` or Aspire broke both servers' builds.
  distDir: process.env.NEXT_DIST_DIR ?? '.next',
  // better-sqlite3 is a native module: it has to stay outside the bundle.
  // The OpenTelemetry SDK (src/instrumentation.node.ts) loads gRPC and patches
  // Node's own modules, so it stays outside the bundle too.
  serverExternalPackages: ['better-sqlite3', '@opentelemetry/sdk-node', '@grpc/grpc-js'],
  // The dev server answers a browser on another host only from these names.
  // Playwright drives it over 127.0.0.1 rather than localhost. A machine in
  // the tailnet reaches it by its MagicDNS name, short or full (`npm run
  // tailnet`). DEV_ORIGINS adds more, comma-separated.
  allowedDevOrigins: [
    '127.0.0.1',
    '**.ts.net', // every label in front: a MagicDNS name is <machine>.<tailnet>.ts.net
    hostname().split('.')[0].toLowerCase(),
    ...(process.env.DEV_ORIGINS ?? '').split(',').map((origin) => origin.trim()).filter(Boolean),
  ],
  // data/ holds the database and `npm run dev`'s own log. On Linux the dev
  // watcher sees every write there, and each log line triggered a rebuild and
  // a reload that cut off server actions in flight.
  webpack(webpackConfig, { dev }) {
    if (dev) {
      webpackConfig.watchOptions = {
        ...webpackConfig.watchOptions,
        ignored: ['**/node_modules/**', '**/.git/**', '**/.next/**', '**/.next-e2e/**', '**/data/**'],
      };
    }
    return webpackConfig;
  },
};

export default config;
