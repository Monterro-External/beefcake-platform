import next from 'eslint-config-next';

// A plain date glued to a UTC midnight or end of day (`${day}T00:00:00.000Z`)
// is the site's day boundary only when the site is in UTC, which no Nordic site
// is. That is how classes, errors and seed cut-offs landed on the wrong day
// (BCPLA-18, BCPLA-20). A midday UTC time falls on the same Nordic day, so seed
// timestamps such as T10:00 are left alone, and so are site-local times with an
// offset (`T00:00:00+02:00`) or bare wall-clock times (`T23:14:07`): only `Z`
// or a zero offset (`+00:00`) marks UTC.
const UTC_DAY = {
  selector: 'TemplateElement[value.raw=/^T(?:00|23):[0-9:.]*(?:Z|[+-]00:?00)/]',
  message:
    'A plain date with a UTC time is not the site-local day. Use startOfDay(day, timezone) or localDay(at, timezone) from src/domain/dates.ts.',
};

// Value lists are string-literal unions or `as const` arrays declared once in
// src/domain, so the schema can import them (CODING_STANDARDS.md, Domain).
const NO_ENUM = {
  selector: 'TSEnumDeclaration',
  message: 'Use a string-literal union or an as-const array in src/domain instead of enum.',
};

// Pure domain (docs/agents/rules.md): a domain function takes the instant as
// an argument, so it is replayable and testable without a clock. `new Date(x)`
// turns a passed-in value into a date and stays allowed; only the
// zero-argument form reads the real clock (BCPLA-131).
const DOMAIN_NO_CLOCK_NEW_DATE = {
  selector: "NewExpression[callee.name='Date'][arguments.length=0]",
  message: 'Domain code takes the instant in. Pass it as an argument instead of new Date().',
};

const DOMAIN_NO_CLOCK_IMPORT_MESSAGE =
  'Keep domain code free of the database and the app clock (docs/agents/rules.md, Pure domain). ' +
  'Import only other domain modules (@/domain/*), the seeded random generator (@/lib/rng), relative paths and npm packages; pass anything else in as an argument.';

const DOMAIN_NO_DATE_NOW_MESSAGE =
  'Domain code takes the instant in. Pass it as an argument instead of Date.now().';

const SEED_NO_MATH_RANDOM_MESSAGE =
  'The seed must stay deterministic. Use createRng from src/lib/rng.ts instead of Math.random, so the same --seed and --today give an identical database.';

// Tenant isolation (ADR-0001): a table or the db handle imported directly,
// by alias or relative path. Shared by the tenant-isolation block and the
// pure-domain block: both set @typescript-eslint/no-restricted-imports, and a
// later block's setting replaces an earlier one's for files both match, so
// the domain block carries this pattern itself and the tenant-isolation block
// skips src/domain (BCPLA-124).
const DIRECT_TABLE_IMPORT = {
  regex: '(^@/|/)db/(schema|client)$',
  allowTypeImports: true,
  message:
    'Reach tables through a repository in src/db/repositories, which takes a TenantScope and guards its rows (ADR-0001). Type-only imports are fine.',
};

// The selectors every block below starts from. Each no-restricted-syntax
// array spreads this instead of listing UTC_DAY and NO_ENUM again, so a
// selector added here reaches every block without having to be copied into
// each one by hand. dates.ts is the one block that drops a base selector
// (UTC_DAY); it does that by filtering this list, not by leaving it out of
// a hand-written array (BCPLA-131 review).
const BASE_SELECTORS = [UTC_DAY, NO_ENUM];

const config = [
  {
    ignores: [
      '.next/**',
      '.next-e2e/**',
      'node_modules/**',
      'coverage/**',
      'data/**',
      'src/db/migrations/**',
      'playwright-report/**',
      'test-results/**',
      // Agent worktrees: each has its own .next output and its own lint run.
      '.claude/**',
    ],
  },
  ...next,
  {
    // Merged into the design-token block below for .tsx files under src/app:
    // a later block's no-restricted-syntax replaces this one, never adds to it.
    files: ['src/**/*.ts', 'src/**/*.tsx', 'scripts/**/*.ts'],
    ignores: ['src/domain/dates.ts'],
    rules: { 'no-restricted-syntax': ['error', ...BASE_SELECTORS] },
  },
  {
    // dates.ts is exempt from UTC_DAY above, not from the enum ban or the
    // zero-argument new Date() ban: it still builds day boundaries, never
    // reads the clock itself. Drop UTC_DAY from BASE_SELECTORS rather than
    // writing out the rest by hand, so it still gets any selector later
    // added to the base.
    files: ['src/domain/dates.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        DOMAIN_NO_CLOCK_NEW_DATE,
        ...BASE_SELECTORS.filter((selector) => selector !== UTC_DAY),
      ],
    },
  },
  {
    // Spreads BASE_SELECTORS from above instead of repeating UTC_DAY and
    // NO_ENUM: a later block's no-restricted-syntax replaces an earlier
    // one's for files both match, it does not merge with it (BCPLA-131).
    files: ['src/domain/**/*.ts'],
    ignores: ['src/domain/dates.ts'],
    rules: {
      'no-restricted-syntax': ['error', DOMAIN_NO_CLOCK_NEW_DATE, ...BASE_SELECTORS],
    },
  },
  {
    // Pure domain (docs/agents/rules.md): no database, no app clock, no other
    // app module. An allowlist, not a denylist of @/db and @/lib/clock,
    // because the app clock module itself imports the database client: a
    // denylist alone would miss it, and the allowlist also catches a new
    // impure dependency under a name this rule never named (BCPLA-131).
    // Applies to dates.ts too: it is domain code like everything else here.
    files: ['src/domain/**/*.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              // Every @/ import except another domain module or the seeded
              // random generator. A gitignore-style `group` with negation
              // (`['@/**', '!@/domain/**']`) cannot re-include a path once a
              // broader pattern already excludes it, so this uses `regex`
              // instead (verified against the ESLint Node API).
              regex: '^@/(?!domain/|lib/rng$)',
              message: DOMAIN_NO_CLOCK_IMPORT_MESSAGE,
            },
            // Also catches a relative import of a table or the db handle,
            // which the @/ regex above does not see.
            DIRECT_TABLE_IMPORT,
          ],
          paths: [
            { name: 'drizzle-orm', message: DOMAIN_NO_CLOCK_IMPORT_MESSAGE },
            { name: 'better-sqlite3', message: DOMAIN_NO_CLOCK_IMPORT_MESSAGE },
          ],
        },
      ],
      'no-restricted-properties': [
        'error',
        { object: 'Date', property: 'now', message: DOMAIN_NO_DATE_NOW_MESSAGE },
      ],
    },
  },
  {
    // The seed must be deterministic: the same --seed and --today give an
    // identical database. Math.random stays allowed everywhere else, for
    // example runtime id generation (docs/agents/rules.md, The seed).
    files: ['src/db/seed/**/*.ts'],
    rules: {
      'no-restricted-properties': [
        'error',
        { object: 'Math', property: 'random', message: SEED_NO_MATH_RANDOM_MESSAGE },
      ],
    },
  },
  {
    // Failures go to the errors table through recordError(); CLIs write to
    // process.stdout and process.stderr. The OpenTelemetry bridge wraps console
    // itself, so it is the one file allowed to touch it.
    files: ['src/**/*.ts', 'src/**/*.tsx'],
    ignores: ['src/instrumentation.node.ts'],
    rules: { 'no-console': 'error' },
  },
  {
    // Design tokens are the only source of colour, type, spacing and radius.
    // An arbitrary value or a raw hex here is drift: it renders correctly and is
    // invisible to the Figma library, so the two diverge silently. Add a token
    // in src/app/globals.css instead, then use its class.
    // Structural arbitraries (grid-cols-[auto_1fr] and friends) are not tokens
    // and are deliberately not matched.
    files: ['src/components/**/*.tsx', 'src/app/**/*.tsx'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector:
            "Literal[value=/(?:^|\\s)(?:text|bg|border|fill|stroke|p|px|py|pt|pb|pl|pr|m|mx|my|mt|mb|ml|mr|gap|gap-x|gap-y|space-x|space-y|w|h|min-w|min-h|max-w|max-h|rounded|leading|tracking)-\\[/]",
          message:
            'Arbitrary Tailwind value. Add a token in src/app/globals.css and use its class.',
        },
        {
          selector: 'Literal[value=/#[0-9a-fA-F]{3,8}\\b/]',
          message: 'Raw hex colour. Use a colour token from src/app/globals.css.',
        },
        {
          selector:
            "Literal[value=/(?:^|\\s)(?:bg|text|border|fill|stroke|ring|divide|outline|shadow)-(?:ink|ink-muted|line|surface|surface-raised|accent|accent-soft|good|warn|bad)(?:-[a-z-]+)?\\/[0-9]+/]",
          message:
            'Alpha modifier on a colour token. Figma variables cannot alias a colour with a new alpha. Add an explicit tint token instead.',
        },
        ...BASE_SELECTORS,
      ],
    },
  },
  {
    files: ['**/*.ts', '**/*.tsx'],
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/consistent-type-imports': 'off',
      'import/no-anonymous-default-export': 'off',
    },
  },
  {
    // Tenant isolation (ADR-0001, docs/agents/rules.md): tables and the db
    // handle are reached through src/db/repositories, never directly. The one
    // standing exception is src/export/reports.ts (ADR-0009). Type-only imports
    // are fine.
    //
    // The allowlist below is the only list of exceptions. Each entry says why it
    // is there. Add a file only with a reviewer's agreement, and take it off when
    // its queries move into a repository (BCPLA-127, BCPLA-128, BCPLA-129).
    // Brackets in a path are escaped: unescaped, [tenantId] is a glob class.
    files: ['src/**/*.ts', 'src/**/*.tsx'],
    ignores: [
      'src/db/**',
      // The pure-domain block above sets this rule for src/domain, with
      // DIRECT_TABLE_IMPORT among its patterns. Matching it here too would
      // replace that block's allowlist, not add to it.
      'src/domain/**',
      'src/export/reports.ts',
      // Raw queries still to move into repositories:
      'src/lib/session.ts', // reads users, and joins tenants and sites, for the persona switcher
      'src/lib/clock.ts', // reads seed_meta for the pinned today
      'src/app/page.tsx', // reads seed_meta and counts tenants for the landing page
      'src/app/actions/session.ts', // reads users to switch persona
      'src/app/actions/bookings.ts', // raw bookings queries
      'src/app/actions/subscriptions.ts', // raw freezes, members, sites, subscriptions
      'src/app/(admin)/admin/\\[tenantId\\]/page.tsx', // reads tenant_settings rows for the override list
      'src/app/(member)/me/page.tsx', // raw bookings query
      'src/app/(tenant)/app/settings/page.tsx', // raw tenant_settings and users
      'src/app/(tenant)/app/payments/\\[runId\\]/page.tsx', // raw charges, members, payment runs
      'src/app/(tenant)/app/classes/\\[classId\\]/page.tsx', // raw bookings, members, users
      'src/app/(tenant)/app/members/\\[memberId\\]/page.tsx', // raw bookings, classes, payment runs
      'src/jobs/runner.ts', // inserts job_runs, reads seed_meta and tenants
      'src/jobs/payment-run.ts', // raw charges, payment runs, receipts, subscriptions
      'src/jobs/access-sync.ts', // raw members, plans, sites, subscriptions
      'src/jobs/waitlist-promote.ts', // raw bookings
      'src/export/signals.ts', // raw errors, events, payment runs, seed_meta, tenants
      // Command lines own the process's connection: they open it and close it.
      'src/jobs/cli.ts',
      'src/export/cli.ts',
      'src/export/intent-outcomes-cli.ts',
      'src/intent-measure/cli.ts',
      'src/intent-demo/traffic.ts',
    ],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [DIRECT_TABLE_IMPORT],
        },
      ],
    },
  },
  {
    // Playwright best practice: an un-awaited action or assertion passes silently.
    files: ['tests/e2e/**/*.ts'],
    languageOptions: { parserOptions: { project: './tests/e2e/tsconfig.json', tsconfigRootDir: import.meta.dirname } },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      // A second tab records a second video, and the PR evidence timeline
      // (.github/scripts/bdd-timeline.cjs) needs exactly one per test. Before
      // this rule it failed only in CI's acceptance job (BCPLA-85, AS-2).
      'no-restricted-syntax': [
        'error',
        {
          selector: "CallExpression[callee.property.name='newPage']",
          message:
            'One tab per test: a second page records a second video and the PR evidence timeline goes missing. Drive the scenario in `page`.',
        },
      ],
    },
  },
];

export default config;
