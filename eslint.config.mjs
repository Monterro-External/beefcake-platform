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
    rules: { 'no-restricted-syntax': ['error', UTC_DAY, NO_ENUM] },
  },
  {
    // dates.ts is exempt from UTC_DAY above, not from the enum ban.
    files: ['src/domain/dates.ts'],
    rules: { 'no-restricted-syntax': ['error', NO_ENUM] },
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
        UTC_DAY,
        NO_ENUM,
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
    ],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '(^@/|/)db/(schema|client)$',
              allowTypeImports: true,
              message:
                'Reach tables through a repository in src/db/repositories, which takes a TenantScope and guards its rows (ADR-0001). Type-only imports are fine.',
            },
          ],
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
