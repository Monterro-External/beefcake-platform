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
