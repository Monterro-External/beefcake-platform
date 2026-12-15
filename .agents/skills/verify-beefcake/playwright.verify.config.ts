import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, devices } from '@playwright/test';
import site from './site.json';

// Drives the site under Aspire (port in site.json); starts no server of its own (unlike
// playwright.config.ts, whose e2e server is :3100). Artifacts go to the open
// run's evidence directory, which launch.mjs creates and cleanup.mjs keeps.
const statePath = resolve(__dirname, '../../../data/verify/.state.json');
if (!existsSync(statePath)) throw new Error('No verification run is open: run .agents/skills/verify-beefcake/scripts/launch.mjs first');
const { evidenceDir } = JSON.parse(readFileSync(statePath, 'utf8')) as { evidenceDir: string };

// Each invocation gets its own folder, so a second drive in the same run keeps
// the first one's report and artifacts. Set once in the runner process; the
// workers it spawns inherit it.
process.env.VERIFY_DRIVE ??= `drive-${new Date().toISOString().replace(/[:.]/g, '-')}`;
const driveDir = resolve(evidenceDir, process.env.VERIFY_DRIVE);

export default defineConfig({
  testDir: './journeys',
  testMatch: '*.verify.ts',
  // One SQLite file behind one site.
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 90_000,
  outputDir: resolve(driveDir, 'artifacts'),
  reporter: [['list'], ['json', { outputFile: resolve(driveDir, 'report.json') }]],
  use: {
    // 127.0.0.1, not localhost: signIn() sets the persona cookie for that host.
    baseURL: `http://127.0.0.1:${site.port}`,
    trace: 'on',
    screenshot: 'on',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
