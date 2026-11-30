# Self-hosted Langfuse on Azure: what it needs, access and retention controls (BCPLA-62)

Question: what does Langfuse's own documentation say about running Langfuse on
Azure, which access controls and which data retention controls does the
self-hosted open-source edition have, and which are licence-gated?

The decision that Langfuse runs in Azure is made. This note records what the
product allows, not what to choose. Context: the logs will hold text typed by
gym staff, including members' names, for many tenants in one Langfuse instance.

## Method

- Branch `research/langfuse-on-azure` from `origin/develop`. No changes outside this file.
- Primary sources only, read on 2026-11-30:
  - Langfuse docs, pages labelled `Version: v4`, read as raw Markdown (`<url>.md`).
  - The `langfuse/langfuse-terraform-azure` README on `main`.
  - Langfuse public API OpenAPI spec (`https://cloud.langfuse.com/generated/api/openapi.yml`).
  - Aspire docs through `aspire docs get <slug>` (Aspire CLI 13.6.0), same content as aspire.dev.
  - Microsoft Learn through the Microsoft Learn MCP tools.
- Every fact below is a quote with its URL. "Not stated" means the sources read
  do not say it; nothing is filled in from memory.
- The proof of concept referred to is `aspire-apphost/apphost.mts` on
  `origin/claude/feature/bcpro-159-intent-box-poc`: six `addContainer()` resources
  (web, worker, Postgres 17, ClickHouse, Redis 7, MinIO) with named volumes.

## 1. Running Langfuse on Azure

### 1.1 The documented way: Terraform module on AKS

Current major version is v4: every self-hosting page read carries
`label: "Version: v4"`, and the Terraform README says "The module deploys the
Langfuse Helm chart v2 (`langfuse_helm_chart_version`), which ships Langfuse v4"
(<https://github.com/langfuse/langfuse-terraform-azure>).

Langfuse lists Azure among "Production self-hosting" options, and says "Unless
marked as community-supported, these deployment options are maintained and
tested by the Langfuse team." Docker Compose is "Local use and testing ...
Single VM without high availability, scaling, or backups"
(<https://langfuse.com/self-hosting>).

The Azure guide is one thing: "deploy Langfuse on Azure using the official
Terraform module (langfuse/langfuse-terraform-azure)". "Alternatively, you can
deploy Langfuse on Kubernetes using the Helm chart."
(<https://langfuse.com/self-hosting/deployment/azure>). So yes, Langfuse
publishes both a Terraform reference for Azure and a Helm chart; the Terraform
module installs the Helm chart into AKS.

The module "aims to provide a production-ready, secure, and scalable deployment
using managed services whenever possible". What stands in for each component,
from the README's Architecture and Resources sections:

| Langfuse component | Azure service in the module | Source quote |
|---|---|---|
| Web and worker containers | Azure Kubernetes Service, via `helm_release.langfuse` | "Azure Kubernetes Service (AKS) cluster with: System node pool, User node pool, Managed identities, Network security groups" |
| Postgres | Azure Database for PostgreSQL Flexible Server | "Azure Database for PostgreSQL Flexible Server with: High availability configuration, Private endpoint, Network security rules" |
| ClickHouse | In-cluster on AKS (no Azure managed service), or external | "By default the Langfuse Helm chart v2 deploys a ClickHouse cluster into the AKS cluster through the official ClickHouse Kubernetes operator"; "To use an existing ClickHouse instead — for example ClickHouse Cloud — set `external_clickhouse`." |
| Redis | Azure Managed Redis | "Azure Managed Redis with: Private endpoint, Network security rules"; "Azure Cache for Redis is replaced by Azure Managed Redis." |
| Blob storage | Azure Storage Account, blob | "Azure Storage Account with: Blob storage, Private endpoint, Network security rules" |
| Ingress, TLS, DNS | Application Gateway with WAF, Key Vault, Azure DNS zone | "Azure Application Gateway for ingress with: Web Application Firewall (WAF), SSL termination" |

All from <https://github.com/langfuse/langfuse-terraform-azure>. Also there:
the module additionally installs cert-manager and the ClickHouse operator; the
identity running `terraform apply` "needs `Microsoft.Authorization/roleAssignments/write`
on the target scope — the built-in Owner or User Access Administrator role";
"PostgreSQL and ClickHouse must both use UTC."

Component notes from the per-component docs:

- Postgres: "Managed services that run PostgreSQL, such as Amazon RDS, Azure
  Database for PostgreSQL, and GCP Cloud SQL, are covered by the official
  support level." "For Langfuse v4, PostgreSQL 16 is recommended and the minimum
  PostgreSQL version is 15" (<https://langfuse.com/self-hosting/deployment/infrastructure/postgres>).
- Redis: "At least version 7 is required and the instance must have
  `maxmemory-policy=noeviction` configured." Azure Managed Redis is covered by
  the official support level, with its own section: "select the **OSS**
  clustering policy", "set **Eviction Policy** to **NoEviction** ... The Azure
  Managed Redis default is `volatile-lru`, which does not meet Langfuse's queue
  requirements", "Use port `10000` and enable TLS", "For production, use a
  private endpoint and disable public network access"
  (<https://langfuse.com/self-hosting/deployment/infrastructure/cache>).
- Blob storage: Azure Blob Storage is "Official". "It does not offer an
  S3-compatible API and requires slightly different configurations." Enabled
  with `LANGFUSE_USE_AZURE_BLOB=true`; "You will need an Azure Blob Storage
  container and a static account key with the necessary permissions."
  (<https://langfuse.com/self-hosting/deployment/infrastructure/blobstorage>).
  Managed identity for Azure Blob: not stated (the page documents an account key only).
- ClickHouse: v4 minimum is ClickHouse 25.12. Support levels: "ClickHouse Cloud:
  Official", "ClickHouse BYOC: Official", "ClickHouse Kubernetes Operator:
  Official", "Bundled with the Langfuse Helm chart: Community", "Single-container
  Docker (development only): Community", "Other managed ClickHouse offerings:
  Community". "ClickHouse Cloud clusters will be provisioned outside your cloud
  environment and your VPC, but ClickHouse offers private links for AWS, GCP, and
  Azure." For ClickHouse Cloud on Azure: "We recommend to set
  `CLICKHOUSE_CLUSTER_ENABLED=false` for now."
  (<https://langfuse.com/self-hosting/deployment/infrastructure/clickhouse>).
  Note the tension inside Langfuse's own material: the Terraform module's default
  is the Helm-bundled ClickHouse, which the ClickHouse page rates "Community".
  An Azure-native managed ClickHouse service: none found on Microsoft Learn
  (searches returned only Power Query/Fabric connector pages).

### 1.2 Stated sizing

Minimums per service (<https://langfuse.com/self-hosting/configuration/scaling#minimum-infrastructure-requirements>):

| Service | Minimum |
|---|---|
| Langfuse Web container | 2 CPU, 4 GiB memory |
| Langfuse Worker container | 2 CPU, 4 GiB memory |
| PostgreSQL | 2 CPU, 4 GiB memory |
| Redis/Valkey | 1 CPU, 1.5 GiB memory |
| ClickHouse | 2 CPU, 8 GiB memory |
| Blob storage | "Serverless (S3 or compatible) or SeaweedFS / MinIO (2 CPU, 4 GiB Memory)" |

- "For production environments, we recommend to use at least 2 CPUs and 4 GB of
  RAM for all containers. You should have at least two instances of the Langfuse
  Web container for high availability." (<https://langfuse.com/self-hosting/deployment/infrastructure/containers>)
- ClickHouse on Kubernetes: "We recommend a minimum of 3 replicas for production
  setups. The number of replicas cannot be increased at runtime without manual
  intervention or downtime."; Keeper: "Use 3 for production high availability."
  (<https://langfuse.com/self-hosting/deployment/infrastructure/clickhouse>)
- Docker Compose (the shape of the PoC): "at least 4 cores, 16 GiB memory, 100
  GiB disk"; "Production deployments size each service separately."
  (<https://langfuse.com/self-hosting/deployment/docker-compose>)
- Terraform module defaults (README Inputs table): AKS node pool
  `Standard_D2s_v6`, 2 to 10 nodes (the usage example shows `Standard_D8s_v6`);
  Postgres `GP_Standard_D2s_v3`, 2 instances, `SameZone` HA, 32768 MB; Redis
  `Balanced_B3` with high availability; ClickHouse 3 replicas at
  `{ cpu = "2", memory = "8Gi" }` with 100Gi each on `managed-csi-premium`, 3
  Keeper replicas at 10Gi; Application Gateway capacity 1; DDoS protection on
  by default.
- Sizing by trace volume or by number of projects: not stated. Azure cost: not stated.

### 1.3 Can the Aspire AppHost deploy this stack to Azure Container Apps as declared?

What Aspire documents:

- Containers deploy to ACA: "Compute resources assigned to an Azure Container
  Apps environment are deployed to Azure Container Apps." A TypeScript AppHost
  is supported (`builder.addAzureContainerAppEnvironment("aca-env")`, package
  via `aspire add azure-appcontainers`). (<https://aspire.dev/deployment/azure/container-apps/>)
- Stateful containers are allowed but not the recommendation: "Azure Container
  Apps can host both your app containers and supporting service containers such
  as databases, caches, or brokers. That flexibility is useful in development and
  some specialized deployments, but managed services are still the recommended
  production default for those dependencies." (same page)
- Volumes become Azure Files: "Aspire translates both named volumes and bind
  mounts into Azure Files-backed mounts in the Container Apps environment."
  (same page)
- ClickHouse on those volumes is documented as failing: "Some database
  integrations, including the ClickHouse integration, can't successfully use data
  volumes after deployment to Azure Container Apps (ACA). This is because ACA
  uses Server Message Block (SMB) to connect containers to data volumes, and some
  systems can't use this connection. ... You can resolve the problem by deploying
  to a Kubernetes cluster, such as Azure Kubernetes Services (AKS)."
  (<https://aspire.dev/integrations/databases/clickhouse/clickhouse-host/>).
  The same page: "TypeScript AppHost support for the ClickHouse integration is
  not yet available."
- Endpoints: "external non-HTTP endpoints aren't supported"; "Azure Container
  Apps supports up to five additional ports per app". The PoC publishes MinIO on
  an HTTP host port for browser media uploads and ClickHouse/Postgres/Redis on
  TCP; internal TCP maps to "One TCP ingress". (<https://aspire.dev/deployment/azure/container-apps/>)
- Aspire has managed-service resources that replace three of the four stores:
  `addAzureManagedRedis("cache")` (<https://aspire.dev/integrations/cloud/azure/azure-cache-redis/azure-cache-redis-host/>),
  and hosting integrations for Azure Database for PostgreSQL and Azure Blob
  Storage (`aspire docs get set-up-azure-database-for-postgresql-in-the-apphost`,
  `set-up-azure-blob-storage-in-the-apphost`). No Azure-managed ClickHouse resource was found.
- Aspire also targets AKS and can install external Helm charts: "Aspire builds
  your container images, pushes them to ACR, generates Helm charts, and installs
  them to the AKS cluster" (<https://aspire.dev/deployment/kubernetes/aks/>);
  `addHelmChart` installs "pre-existing Helm charts ... as part of your Aspire
  Kubernetes deployment" (<https://aspire.dev/deployment/kubernetes/helm-charts/>).

What Microsoft Learn adds about ACA:

- "Container Apps doesn't replicate application data between zones because it's
  designed for stateless workloads." (<https://learn.microsoft.com/azure/reliability/reliability-container-apps>)
- Persistent storage is Azure Files only: "Azure Container Apps doesn't support
  mounting file shares from Azure NetApp Files or Azure Blob Storage." Container
  file system storage "is temporary and disappears when the container shuts down
  or restarts." (<https://learn.microsoft.com/azure/container-apps/storage-mounts>)
- The Consumption profile allows 0.25-4 vCPU and 0.5-8 GiB per replica; dedicated
  profiles D4-D32 give 4-32 vCPU, 16-128 GiB per node
  (<https://learn.microsoft.com/azure/container-apps/workload-profiles-overview>).
  Langfuse's ClickHouse minimum (2 CPU, 8 GiB) sits at the Consumption ceiling.

Reading of the above (the only inference in this note): the AppHost as declared
in the PoC is deployable to ACA mechanically, since `addContainer()` resources
are compute resources and volumes are translated. But as declared it puts
Postgres, ClickHouse, Redis and MinIO on Azure Files mounts, which Aspire's docs
say ClickHouse cannot use on ACA and which both Aspire and Langfuse describe as
not the production shape. Neither Langfuse nor Aspire documents Langfuse on ACA;
Langfuse's documented Azure shape is AKS plus managed Postgres, Redis and Blob.
Whether Langfuse web and worker run correctly on ACA against managed stores is
not stated anywhere read.

## 2. Access controls

Model (<https://langfuse.com/docs/administration/rbac>): "`Organizations` are
the top-level entities that contain projects. `Projects` group all Langfuse data
to allow for fine-grained role-based access control (RBAC)." "By default, users
get assigned a role on the organizational level." "API keys are used to
authenticate with the Langfuse API. They are associated with a project ... API
keys are not tied to a user."

Roles: `Owner`, `Admin`, `Member`, `Viewer`, `None` ("no default access to the
organization, to be used when user should have access to a single project only").

| Control | Open source (no key) | Source |
|---|---|---|
| Organisations and projects, unlimited | Yes ("Projects: Unlimited", "Users: Unlimited") | <https://langfuse.com/pricing-self-host> |
| Organisation-level RBAC | Yes | same |
| Project-level roles (a user sees only some projects in an organisation) | **No, Enterprise Edition** ("Self Hosted: Enterprise Edition"; pricing row "Project-level RBAC: --") | <https://langfuse.com/docs/administration/rbac#project-level-roles> |
| Project API keys, with permission sets (Full access, Developer, Viewer, Application, Scores ingestion) | Yes ("Self Hosted: Available") | <https://langfuse.com/docs/administration/rbac#api-keys> |
| Email/password sign-in | Yes, "enabled by default"; off with `AUTH_DISABLE_USERNAME_PASSWORD=true` | <https://langfuse.com/self-hosting/security/authentication-and-sso> |
| SSO incl. Entra ID (`AUTH_AZURE_AD_CLIENT_ID`, `_CLIENT_SECRET`, `_TENANT_ID`), Okta, custom OIDC | Yes ("Enterprise SSO (e.g. Okta, EntraID): Yes"; "Sign in with Google, AzureAD, GitHub: Yes") | <https://langfuse.com/pricing-self-host>, auth page above |
| SSO enforcement per domain (`AUTH_DOMAINS_WITH_SSO_ENFORCEMENT`), disable sign-up (`AUTH_DISABLE_SIGNUP`) | Yes ("SSO enforcement: Yes") | same |
| Restrict who may create organisations (`LANGFUSE_ALLOWED_ORGANIZATION_CREATORS`) | **No, EE.** "By default, all users who have access to a Langfuse instance can create new organizations." | <https://langfuse.com/self-hosting/administration/organization-creators> |
| SCIM, Organization Management API, organisation API keys | **No, EE** | <https://langfuse.com/docs/administration/scim-and-org-api> |
| Instance Management API | **No, EE** | <https://langfuse.com/pricing-self-host> |
| Audit logs, including read-access logs | **No, EE** | <https://langfuse.com/docs/administration/audit-logs> |
| UI customisation | **No, EE** | <https://langfuse.com/self-hosting/license-key> |

The licence page's own summary: "All core Langfuse features and APIs are
available in the open-source edition without a license key. Enterprise and
Government keys unlock additional features for self-hosted deployments." The key
is `LANGFUSE_EE_LICENSE_KEY` "on both the web and worker containers"
(<https://langfuse.com/self-hosting/license-key>).

Consequences that follow directly from the quoted rules, for many tenants in one
instance: in the open-source edition a user's role is per organisation and
applies to every project in it; narrowing a user to single projects needs
project-level roles (EE) or separate organisations. Data is partitioned by
project, and each project has its own API keys.

Not stated: any tenant concept below the project (row-level or per-`userId`
access inside a project); whether an instance-wide admin role exists in the
open-source edition; Enterprise price ("Custom Pricing").

## 3. Data retention, deletion and masking

### 3.1 Retention

- Default: "On self-hosted instances, data is stored indefinitely by default."
  (<https://langfuse.com/docs/administration/data-retention>)
- Per-project retention policy: **Enterprise Edition** on self-hosted ("Self
  Hosted: Enterprise Edition"; pricing row "Data retention management: --" for
  Open Source). "Data retention is configured on a project level, and we accept
  a number of days with a minimum of 3 days." "There is no organization- or
  team-level retention policy." "On self-hosted instances, retention cleanup
  runs once a day by default." (same page)
- What it deletes: "traces, observations, scores, and media assets that are older
  than the configured retention period". "Project data retention does not delete
  audit logs or dataset items." (same page)
- `LANGFUSE_INIT_PROJECT_RETENTION` "sets the retention of the project created at
  startup" (same page; also <https://langfuse.com/self-hosting/administration/headless-initialization>).
  Whether this variable has any effect without a licence key: not stated.
- Self-hosted requirement: "grant `s3:DeleteObject` to the Langfuse IAM role on
  all buckets"; "If you use versioned buckets, delete markers and non-current
  versions need to be removed manually or with a lifecycle rule." The Azure Blob
  equivalent of this permission: not stated.
- Raw events in blob storage are a separate copy, outside the licence question:
  "Langfuse uploads raw event data to the event upload bucket on every ingestion
  request." "It is recommended to configure a bucket lifecycle (expiration)
  policy"; for Azure: "Create a lifecycle management policy with a delete
  action." Langfuse Cloud uses 30 days.
  (<https://langfuse.com/self-hosting/deployment/infrastructure/blobstorage>).
  Whether project retention or trace deletion also removes these raw event
  objects: the retention page's `s3:DeleteObject` requirement implies deletes are
  issued against the buckets, but which objects is not stated.

### 3.2 Deletion (no licence gate stated on any of these)

From <https://langfuse.com/docs/administration/data-deletion>:

- By trace: UI `Delete` button, or `DELETE /api/public/traces/{traceId}`.
- Batch: `DELETE /api/public/traces` with body `{"traceIds": [...]}` (the
  OpenAPI spec shows `traceIds` as the only body property).
- By session: an API recipe (list observations by `sessionId`, delete the trace
  IDs), "Self Hosted: Langfuse v4+".
- By query filter: UI only as documented: "configure your desired filter in the
  traces list ... Then select `Delete` in the `Actions` dropdown."
- By user: there is no dedicated delete-by-user endpoint documented. The page
  describes it as trace deletion: "Trace deletion (e.g., deleting a user's traces
  by `userId` for a data deletion request) removes the traces and their related
  observations and scores. It does **not** remove personal data that may also be
  stored in other objects, such as datasets. To erase a user's data completely,
  delete those objects as well, or delete the entire project." This depends on
  the application setting `userId` on traces
  (<https://langfuse.com/docs/observability/features/users>).
- Whole project or organisation: UI "Danger Zone". "Deleting a project is
  irreversible and all data will be removed." "For very large projects, deletion
  can take multiple days."
- Timing and proof: "Usually, trace data is deleted from our system within 15
  minutes of the delete call. There is no deletion confirmation or notification;
  to verify that your data got deleted, query it again."
- Permission: deleting traces needs `Admin` (`traces:delete`); deleting a project
  needs `Owner` (<https://langfuse.com/docs/administration/rbac>).

Not stated: whether deleting a trace removes the matching raw events from the
event upload bucket, or from ClickHouse backups.

### 3.3 Masking before storage

From <https://langfuse.com/self-hosting/security/data-masking> and
<https://langfuse.com/docs/observability/features/masking>:

- Client-side masking: **open source** ("Client-side data masking: Yes").
  "Data is masked before transmission—sensitive information never reaches
  Langfuse." For JS/TS: "you can provide a `mask` function to the
  `LangfuseSpanProcessor`. This function will be applied to the `input`,
  `output`, and `metadata` of every observation." The function is ours to write;
  Langfuse ships no built-in PII detector in the pages read.
- Server-side ingestion masking: **Enterprise licence** ("This feature requires
  an Enterprise license."). It is an HTTP callback we host
  (`LANGFUSE_INGESTION_MASKING_CALLBACK_URL` on the worker), receiving
  `X-Langfuse-Org-Id` and `X-Langfuse-Project-Id`. Limits stated:
  - "Server-side masking is a centralized safety net, not a replacement for
    client-side masking when sensitive data must never leave the application
    boundary."
  - "Events land in blob storage in the interim before they are masked and
    written to ClickHouse." So unmasked text is in the event bucket first.
  - Default is fail open: "events are processed without masking if the callback
    fails"; `LANGFUSE_INGESTION_MASKING_CALLBACK_FAIL_CLOSED=true` drops them.
  - Only "events ingested via the OpenTelemetry endpoint (`/api/public/otel`)";
    "Events ingested via the legacy `/api/public/ingestion` endpoint are not
    processed through the masking callback."

### 3.4 Summary of gates

| Control | Open source | Enterprise key |
|---|---|---|
| Delete by trace, batch, session, UI filter, project, organisation | Yes | Yes |
| Delete by user | Only as trace deletion filtered on `userId`; no dedicated endpoint | Same |
| Client-side masking in the SDK | Yes | Yes |
| Per-project retention policy | No (data kept indefinitely) | Yes |
| Server-side ingestion masking | No | Yes |
| Audit logs | No | Yes |
| Blob lifecycle rule on the event bucket | Ours to configure in Azure, either edition | Same |

## What remains unknown

- Whether Langfuse web and worker run on Azure Container Apps at all: neither
  Langfuse nor Aspire documents it. Langfuse documents AKS only.
- Where ClickHouse runs if not on AKS: ClickHouse Cloud on Azure is the only
  officially supported non-Kubernetes option named, and it runs "outside your
  cloud environment". Its regions, price and data-processing terms were not read.
- Sizing for our volume: only minimums are stated, nothing per trace or per project.
- Enterprise licence price and terms ("Custom Pricing"; "Bundled with ClickHouse
  Cloud, ClickHouse BYOC, or ClickHouse Private").
- Whether `LANGFUSE_INIT_PROJECT_RETENTION` works without a licence key.
- Whether retention and trace deletion remove the raw event objects in blob
  storage, and what permission that needs on Azure Blob.
- Whether Azure Blob can be used with managed identity instead of an account key.
- Whether the open-source edition has an instance-level admin, and how to stop
  ordinary users creating organisations without the EE allowlist (the only
  documented open-source levers are `AUTH_DISABLE_SIGNUP` and SSO enforcement).
- A programmatic delete-by-`userId` path: the documented API deletes by trace ID
  list only; finding the IDs by `userId` first is implied, not written out.
