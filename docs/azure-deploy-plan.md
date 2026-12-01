# Plan: deploy to Azure through Aspire, from CI/CD

Get the platform into `rg-beefcake-dev`, `rg-beefcake-acc` and `rg-beefcake-pro`
from the AppHost. Two rules:

- **Only CI/CD deploys.** No `aspire deploy` from a laptop; every deploy is a
  GitHub Actions run with an environment, a ref and a log.
- **Aspire locally is Azure.** `aspire start` runs the same resource model,
  image, entrypoint, settings and telemetry as the Container App. The only
  differences are the ones Aspire makes itself (local DCP vs Container Apps).
  The fast edit loop is `npm run dev`, outside Aspire.

## Constraints from the code

- **SQLite stays a local file.** Aspire turns volumes and bind mounts into Azure
  Files on deploy, and Microsoft advises against SQLite on storage mounts. The
  database lives on the container's own disk and is reseeded at start, locally
  and in Azure alike ([ADR 0007](adr/0007-sqlite-for-now.md);
  [Learn](https://learn.microsoft.com/azure/app-service/configure-connect-to-azure-storage#best-practices)).
  So no bind mount of `data/` in the AppHost, not even locally.
- **One replica.** One writer per database file.
- **No scheduled jobs from the AppHost yet.** Container App Jobs are not in the
  TypeScript AppHost API; in dev and acc jobs run by hand in the container.
- **The image must keep `src/` and `tsx`** so the container can reseed itself,
  so the AppHost builds the existing `Dockerfile`, not `addNextJsApp`'s standalone image.
- **E2E reads the database file.** `withDb()` in `tests/e2e/helpers.ts` is called
  ~50 times; a run against a container reads a local copy built from the same seed.
- **Deploy state.** `aspire deploy` caches state per environment under
  `~/.aspire/deployments/`; in CI it is either cached with `actions/cache` or
  every value is passed as `Azure__*` / `Parameters__*`.
- **Prod is out of scope** until Postgres, real sign-in and real integrations exist.
- **Never `aspire destroy`** against these resource groups: it deletes the group.

## Phase 1: one AppHost model, identical locally and in Azure

1. `aspire add azure-appcontainers`; add `addAzureContainerAppEnvironment('aca')`.
2. Replace `addNextJsApp('web', '..')` with `addDockerfile('web', '..')`, the same
   in run and publish mode: `withExternalHttpEndpoints()`, one replica, port 3000.
3. Container entrypoint: `db:reset` from AppHost parameters `seed-scale`,
   `seed-today`, `seed-name`, then `next start`. `TZ=UTC`, `NODE_ENV=production`.
4. Telemetry through `OTEL_EXPORTER_OTLP_ENDPOINT`, which Aspire sets both
   locally and on the managed dashboard in Azure.
5. Update `start-site`, `AGENTS.md` (commands and "Read the logs") and the
   AppHost comments: `aspire start` is now the production-shaped site, and
   `npm run dev` the edit loop.

6. The reset, locally: `npm run env:reset -- --ref <branch> [--scale] [--today] [--seed]`,
   the same inputs as the deploy workflow in phase 3.
   - Checks `ref` out into its own worktree (`.aspire-envs/<ref>`), never the
     current checkout, since parallel sessions share it.
   - Stops the running AppHost and runs `aspire start` from that worktree with the
     inputs as `Parameters__seed_*`. The container builds from the branch and
     reseeds at start, so code and database move together.
   - Database only: a "Reset database" command on `web` in the dashboard restarts
     the container with the same parameters.

Done when `aspire start` serves the persona switcher from the container on a
small seed, its traces are in the dashboard, `npm run env:reset` switches it to
another branch with a fresh database, and `aspire publish -o` shows the same
container and settings that would go to Azure.

## Phase 2: Azure access for the pipeline (one-time, by a human)

1. App registration (or user-assigned identity) per environment with federated
   credentials for GitHub environments `dev`, `acc` and `pro` (ordered from Datakraft; `pro` stays unused until phase 6).
2. Role assignments scoped to each environment's own resource group only:
   Contributor and Role Based Access Control Administrator (Aspire assigns AcrPull to the app).
3. GitHub environments `dev`, `acc`, `pro` with variables `AZURE_CLIENT_ID`,
   `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID`, `AZURE_RESOURCE_GROUP`; protection
   rules on `acc` and `pro`. No stored Azure secrets.

Done when a workflow can `azure/login` into each environment and read its group.

## Phase 3: CI/CD deploys

1. `.github/workflows/deploy.yml`, one workflow for every deploy:
   - push to `develop`: dev, small seed;
   - push to `release/**`: acc, full seed;
   - `workflow_dispatch` with `ref`, `environment` (`dev` | `acc`), `scale`,
     `today`, `seed`: any branch with a fresh database. Same inputs and same
     container start as `npm run env:reset` in phase 1; only the target differs.
2. Steps: checkout `ref`, Node and Aspire CLI, `azure/login` (OIDC),
   `aspire deploy --environment <env> --non-interactive` with
   `Azure__SubscriptionId`, `Azure__ResourceGroup`, `Azure__Location=swedencentral`,
   `Azure__AllowResourceGroupCreation=false` and the seed inputs as `Parameters__*`.
3. Revision labelled with branch and short sha; job summary links the app URL
   and the dashboard. Concurrency group `deploy-<env>`, no cancel in progress.
4. Runbook `docs/runbooks/reset-environment.md`: the `gh workflow run` command,
   resetting only the database (rerun on the same ref), and that tester data is
   lost on each deploy.
5. Container Apps built-in authentication with Entra ID on dev and acc; a
   service principal for Playwright, its secret in the GitHub environment.

Done when `gh workflow run deploy.yml -f ref=<branch> -f environment=acc -f scale=full`
brings acc up on that branch with a matching database, and a push to `develop`
updates dev without anyone touching Azure.

## Phase 4: CI guards the deploy

1. Align Node on 22: the `Dockerfile` moves from 24 to 22, matching CI and the lockfile.
2. PR job: `aspire restore`, lint and typecheck the AppHost, `aspire publish`
   and the image build. Same commands the deploy runs, minus Azure.

Done when a PR that breaks the `Dockerfile` or the AppHost fails before merge.

## Phase 5: e2e against acc

1. `playwright.config.ts`: `E2E_BASE_URL` set means use it and skip `webServer`.
   The same switch runs the suite against the local Aspire container.
2. Tag `@local-db` on tests that read the database after an action; add it to
   `docs/test-tags.md`. Those stay on the PR run.
3. Job `e2e-acc` in `deploy.yml`, after the acc deploy: rebuild the same seed
   locally for `withDb()` reads, run `--grep-invert "@local-db|@wip"`, in the
   `deploy-acc` concurrency group.
4. On failure: `az containerapp logs show`; add this to the log section of `AGENTS.md`.

Done when a deploy to acc is followed by a green `e2e-acc` run with its report.

## Phase 6: prod (separate decision)

ADR for Postgres, sign-in, real PSP, mail and door adapters (outbound IP),
scheduled jobs, and the `main` / `vX.Y.Z` deploy with approval. Not planned here.

## Decisions (docs and defaults)

| Question | Decision | Source |
|---|---|---|
| `aspire start` without hot reload | Yes: same container as Azure; `npm run dev` is the edit loop | the "Aspire locally is Azure" rule above |
| Reset input | Any git ref: branch, tag or sha | `actions/checkout` `ref` accepts all three |
| Container registry | One per environment, provisioned by Aspire | Aspire default for Container Apps |
| Who deploys to acc | Anyone with write access starts it; the `acc` GitHub environment's protection rules gate it | GitHub environments, Aspire "Environments in CI/CD" |
| Sign-in on dev and acc | Container Apps built-in authentication with Entra ID; Playwright signs in with a service principal | Microsoft Learn, Container Apps authentication |
| `e2e-acc` | Required check on the release PR to `main` | `docs/gitflow.md` release flow |
| `@local-db` tests | Stay on the PR run; not rewritten | smallest change |
| Node version | 22 in the `Dockerfile`, CI and `engines` | CI and the npm 10 lockfile already on 22 |

## Open questions

1. Phase 2 is ordered from Datakraft (Simon Johansson, support); waiting on
   client, tenant and subscription IDs per environment.
