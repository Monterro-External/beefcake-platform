import Database from 'better-sqlite3';
import { resolve } from 'node:path';
import { type BrowserContext, type Locator, type Page, type Route, test as base } from '@playwright/test';
import { expect } from '../evidence';
import { type Persona, personaFor, seededToday, signIn, withDb } from '../helpers';

/**
 * Arrangements and shared steps for the intent box scenarios (Spec BCPLA-85).
 *
 * The Gherkin names people the seed does not have (Sara Lind, Anna Berg), a
 * flag the owner normally sets, and answers of the intent engine. Each scenario
 * arranges its own through the `intentBox` fixture of `test` below, and the
 * fixture puts everything back when the test ends, pass or fail:
 *
 *  - `flag(tenantName, on)`: the tenant's `intent_box` flag, restored afterwards;
 *  - `setting(tenantName, key, value)`: one tenant setting, restored afterwards
 *    together with the `settings.changed` events the test caused for that key;
 *  - `member({ name, ... })`: a member by that name with an active subscription
 *    and exactly the freezes asked for, replaced if a run left one behind and
 *    removed afterwards with whatever the test did to them;
 *  - `noMember({ email, name })`: nobody at the tenant has that email or that
 *    name, now and again afterwards, so a member the test registers through an
 *    intent card is gone before the next run or retry;
 *  - `neverUsed(role, tenantName)`: that staff user has not acknowledged the
 *    first-use notice. EVERY OTHER test starts with the notice already
 *    acknowledged by all tenant staff (the automatic `noticeAcknowledged`
 *    fixture, undone afterwards), so the box asks at once; only a scenario
 *    about the notice calls this;
 *  - `onlyArrangedNamed(word, tenantName?)`: sets the seeded members whose name
 *    the word matches aside, so the arranged ones are the only matches, and
 *    brings them back afterwards;
 *  - `fake(script)`: scripts the deterministic fake intent engine for this
 *    browser context: an answer for one exact text, a model unavailable or slow.
 *    It is a cookie the ask route reads outside production
 *    (`src/app/(tenant)/app/_intent/fake-script.ts`); the script's shape is
 *    `FakeIntentScript` in `src/integrations/intent/fake-engine.ts`.
 *
 * The fixture also removes the usage events (`intent.confirmed`,
 * `intent.dismissed`) recorded while the test ran. One can still arrive after
 * that, sent as the test's page closes with an intent card open, so a test
 * that reads events takes an `eventMark()` first and reads with `eventsSince()`.
 *
 * Black box like every e2e helper: SQL and the browser, nothing from `src`.
 */

const DB_PATH = resolve(process.env.BEEFCAKE_DB ?? 'data/beefcake.db');
/** Every row this file adds has this in its id, which is how it is found again. */
const PREFIX = 'e2eib';
const FAKE_SCRIPT_COOKIE = 'beefcake_dev_intent_fake';

function withWritableDb<T>(work: (db: Database.Database) => T): T {
  const db = new Database(DB_PATH);
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  try {
    return db.transaction(() => work(db))();
  } finally {
    db.close();
  }
}

function tenantIdOf(tenantName: string): string {
  const row = withDb((db) => db.prepare('select id from tenants where name = ?').get(tenantName) as { id: string } | undefined);
  if (row === undefined) throw new Error(`No tenant ${tenantName}; run npm run db:reset -- --scale small`);
  return row.id;
}

/** 'YYYY-MM-DD' plus a number of days. */
export function addDays(day: string, days: number): string {
  const at = new Date(`${day}T00:00:00.000Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// The flag
// ---------------------------------------------------------------------------

const FLAG_KEY = 'flag_intent_box';

function readFlag(tenantId: string): string | null {
  return withDb((db) => {
    const row = db.prepare('select value from tenant_settings where tenant_id = ? and key = ?').get(tenantId, FLAG_KEY) as
      | { value: string }
      | undefined;
    return row?.value ?? null;
  });
}

function writeFlag(tenantId: string, value: string | null): void {
  withWritableDb((db) => {
    if (value === null) {
      db.prepare('delete from tenant_settings where tenant_id = ? and key = ?').run(tenantId, FLAG_KEY);
      return;
    }
    db.prepare(
      `insert into tenant_settings (tenant_id, key, value, updated_at) values (?, ?, ?, ?)
       on conflict (tenant_id, key) do update set value = excluded.value, updated_at = excluded.updated_at`,
    ).run(tenantId, FLAG_KEY, value, `${seededToday()}T06:00:00.000Z`);
  });
}

/** What the owner's switch recorded (the acceptance and the flag change), removed with the flag's restore. */
function removeFlagEvents(tenantId: string): void {
  withWritableDb((db) => {
    db.prepare("delete from events where tenant_id = ? and subject_type = 'flag' and subject_id = 'intent_box'").run(tenantId);
  });
}

/** The events recorded about a tenant's intent box flag, oldest first. */
export function intentBoxFlagEvents(tenantId: string): { action: string; actorId: string | null; payload: unknown }[] {
  return withDb((db) =>
    (
      db
        .prepare(
          `select action, actor_id as actorId, payload_json as payload from events
            where tenant_id = ? and subject_type = 'flag' and subject_id = 'intent_box' order by at, action`,
        )
        .all(tenantId) as { action: string; actorId: string | null; payload: string }[]
    ).map((row) => ({ ...row, payload: JSON.parse(row.payload) as unknown })),
  );
}

// ---------------------------------------------------------------------------
// The first-use notice
// ---------------------------------------------------------------------------

/**
 * Mark the first-use notice acknowledged for every tenant staff user who has
 * not acknowledged it, and say who they were so it can be undone.
 */
function acknowledgeNoticeForAllStaff(): string[] {
  return withWritableDb((db) => {
    const staff = (
      db
        .prepare(
          `select id from users
            where role in ('owner', 'site_manager', 'front_desk') and intent_notice_acknowledged_at is null`,
        )
        .all() as { id: string }[]
    ).map((row) => row.id);
    db.prepare(
      `update users set intent_notice_acknowledged_at = ?
        where role in ('owner', 'site_manager', 'front_desk') and intent_notice_acknowledged_at is null`,
    ).run(`${seededToday()}T06:00:00.000Z`);
    return staff;
  });
}

function unacknowledgeNotice(userIds: readonly string[]): void {
  if (userIds.length === 0) return;
  withWritableDb((db) => {
    const clear = db.prepare('update users set intent_notice_acknowledged_at = null where id = ?');
    for (const userId of userIds) clear.run(userId);
  });
}

// ---------------------------------------------------------------------------
// A tenant setting
// ---------------------------------------------------------------------------

/** The stored value of one tenant setting, or null when the tenant has no row and runs on the default. */
export function settingOf(tenantName: string, key: string): string | null {
  const tenantId = tenantIdOf(tenantName);
  return withDb((db) => {
    const row = db.prepare('select value from tenant_settings where tenant_id = ? and key = ?').get(tenantId, key) as
      | { value: string }
      | undefined;
    return row?.value ?? null;
  });
}

function writeSetting(tenantId: string, key: string, value: string | null): void {
  withWritableDb((db) => {
    if (value === null) {
      db.prepare('delete from tenant_settings where tenant_id = ? and key = ?').run(tenantId, key);
      return;
    }
    db.prepare(
      `insert into tenant_settings (tenant_id, key, value, updated_at) values (?, ?, ?, ?)
       on conflict (tenant_id, key) do update set value = excluded.value, updated_at = excluded.updated_at`,
    ).run(tenantId, key, value, `${seededToday()}T06:00:00.000Z`);
  });
}

function settingEventIds(tenantId: string, key: string): string[] {
  return withDb((db) =>
    (
      db
        .prepare("select id from events where tenant_id = ? and action = 'settings.changed' and subject_id = ?")
        .all(tenantId, key) as { id: string }[]
    ).map((row) => row.id),
  );
}

/** How many members of the tenant are active, as the Members list counts its Active filter. */
export function activeMembersOf(tenantName: string): number {
  const tenantId = tenantIdOf(tenantName);
  return withDb(
    (db) =>
      (db.prepare("select count(*) as n from members where tenant_id = ? and status = 'active'").get(tenantId) as { n: number }).n,
  );
}

// ---------------------------------------------------------------------------
// Members
// ---------------------------------------------------------------------------

export interface ArrangedFreeze {
  /** Days from the seeded today to the first frozen day. Negative is in the past. */
  readonly startsIn: number;
  /** How many days the freeze lasts. */
  readonly days: number;
  readonly months?: number;
  readonly reason?: string;
}

export interface ArrangedMemberOptions {
  readonly name: string;
  /** Defaults to Puls Träning. */
  readonly tenantName?: string;
  /** Defaults to the name as an address at example.se: sara.lind@example.se. */
  readonly email?: string;
  /** A plan by name. Defaults to the tenant's first plan without a binding period. */
  readonly planName?: string;
  /** A site by name. Defaults to the tenant's first site. */
  readonly siteName?: string;
  /** Days from the seeded today to the end of the binding period. Omit for none. */
  readonly bindingEndsIn?: number;
  /** Defaults to none: a subscription that has never been frozen. */
  readonly freezes?: readonly ArrangedFreeze[];
}

export interface ArrangedMember {
  readonly memberId: string;
  readonly subscriptionId: string;
  readonly tenantId: string;
  readonly name: string;
  readonly email: string;
  readonly siteName: string;
  readonly planName: string;
}

function slug(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[^a-z0-9]+/g, '.')
    .replace(/^\.|\.$/g, '');
}

/**
 * Add a member by this name with an active subscription. Replaces the member a
 * previous run arranged under the same name, so it can be called again and again.
 */
export function arrangeMember(options: ArrangedMemberOptions): ArrangedMember {
  const tenantId = tenantIdOf(options.tenantName ?? 'Puls Träning');
  const key = slug(options.name).replace(/\./g, '');
  const memberId = `mem_${PREFIX}_${tenantId.slice(-4)}_${key}`;
  const subscriptionId = `sub_${PREFIX}_${tenantId.slice(-4)}_${key}`;
  const email = options.email ?? `${slug(options.name)}@example.se`;
  const today = seededToday();
  const createdAt = `${addDays(today, -400)}T08:00:00.000Z`;

  removeMembers([memberId]);
  return withWritableDb((db) => {
    const site = (
      options.siteName === undefined
        ? db.prepare('select id, name from sites where tenant_id = ? order by id limit 1').get(tenantId)
        : db.prepare('select id, name from sites where tenant_id = ? and name = ?').get(tenantId, options.siteName)
    ) as { id: string; name: string } | undefined;
    const plan = (
      options.planName === undefined
        ? db.prepare('select id, name from plans where tenant_id = ? and binding_months = 0 order by id limit 1').get(tenantId)
        : db.prepare('select id, name from plans where tenant_id = ? and name = ?').get(tenantId, options.planName)
    ) as { id: string; name: string } | undefined;
    if (site === undefined || plan === undefined) throw new Error(`No such site or plan for ${options.name}`);

    db.prepare(
      `insert into members (id, tenant_id, home_site_id, name, email, phone, status, card_id, birth_year, joined_on, created_at)
       values (?, ?, ?, ?, ?, '+46700000000', 'active', ?, 1990, ?, ?)`,
    ).run(memberId, tenantId, site.id, options.name, email, `card_${PREFIX}_${tenantId.slice(-4)}_${key}`, addDays(today, -400), createdAt);
    db.prepare(
      `insert into subscriptions (id, tenant_id, member_id, plan_id, status, started_on, binding_until, created_at)
       values (?, ?, ?, ?, 'active', ?, ?, ?)`,
    ).run(
      subscriptionId,
      tenantId,
      memberId,
      plan.id,
      addDays(today, -400),
      options.bindingEndsIn === undefined ? null : addDays(today, options.bindingEndsIn),
      createdAt,
    );
    (options.freezes ?? []).forEach((freeze, index) => {
      const startsOn = addDays(today, freeze.startsIn);
      db.prepare(
        `insert into freezes (id, tenant_id, subscription_id, starts_on, ends_on, months, reason, created_at)
         values (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        `frz_${PREFIX}_${tenantId.slice(-4)}_${key}_${index + 1}`,
        tenantId,
        subscriptionId,
        startsOn,
        addDays(startsOn, freeze.days - 1),
        freeze.months ?? Math.max(1, Math.round(freeze.days / 30)),
        freeze.reason ?? 'travel',
        createdAt,
      );
    });
    return { memberId, subscriptionId, tenantId, name: options.name, email, siteName: site.name, planName: plan.name };
  });
}

/** Remove arranged members with everything the tests did to them. Safe when they are absent. */
export function removeMembers(memberIds: readonly string[]): void {
  if (memberIds.length === 0) return;
  withWritableDb((db) => {
    for (const memberId of memberIds) {
      const member = db.prepare('select email from members where id = ?').get(memberId) as { email: string } | undefined;
      const subscriptions = (
        db.prepare('select id from subscriptions where member_id = ?').all(memberId) as { id: string }[]
      ).map((row) => row.id);
      for (const subscriptionId of subscriptions) {
        db.prepare('delete from freezes where subscription_id = ?').run(subscriptionId);
        db.prepare("delete from events where subject_type = 'subscription' and subject_id = ?").run(subscriptionId);
      }
      db.prepare("delete from events where subject_type = 'member' and subject_id = ?").run(memberId);
      if (member !== undefined) db.prepare('delete from outbox where recipient = ?').run(member.email);
      db.prepare('delete from subscriptions where member_id = ?').run(memberId);
      db.prepare('delete from members where id = ?').run(memberId);
    }
  });
}

export interface MemberWanted {
  /** Defaults to Puls Träning. */
  readonly tenantName?: string;
  readonly email?: string;
  readonly name?: string;
}

/** The ids of the tenant's members with this email or this name, as registered. */
export function memberIdsOf(wanted: MemberWanted): string[] {
  const tenantId = tenantIdOf(wanted.tenantName ?? 'Puls Träning');
  return withDb((db) =>
    (
      db
        .prepare('select id from members where tenant_id = ? and (email = ? or name = ?) order by id')
        .all(tenantId, wanted.email ?? null, wanted.name ?? null) as { id: string }[]
    ).map((row) => row.id),
  );
}

/** The freezes on a subscription, oldest first, read from the database. */
export function freezesOf(subscriptionId: string): { startsOn: string; endsOn: string; months: number; reason: string }[] {
  return withDb(
    (db) =>
      db
        .prepare(
          'select starts_on as startsOn, ends_on as endsOn, months, reason from freezes where subscription_id = ? order by starts_on',
        )
        .all(subscriptionId) as { startsOn: string; endsOn: string; months: number; reason: string }[],
  );
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

/**
 * A place in the events stream: everything recorded later is after it. Take one
 * right before the steps whose events a test reads, so that what earlier tests
 * and earlier runs left in the shared database is never counted.
 */
export function eventMark(): number {
  return withDb((db) => (db.prepare('select coalesce(max(rowid), 0) as mark from events').get() as { mark: number }).mark);
}

export interface RecordedEvent {
  readonly action: string;
  readonly actorId: string | null;
  readonly subjectType: string | null;
  readonly subjectId: string | null;
  readonly payload: Record<string, unknown>;
}

/**
 * The tenant's events recorded after a mark whose action starts with `prefix`
 * (`intent.` for the intent box's usage events), oldest first.
 */
export function eventsSince(mark: number, tenantName: string, prefix: string): RecordedEvent[] {
  const tenantId = tenantIdOf(tenantName);
  return withDb((db) =>
    (
      db
        .prepare(
          `select action, actor_id as actorId, subject_type as subjectType, subject_id as subjectId, payload_json as payloadJson
             from events where rowid > ? and tenant_id = ? and substr(action, 1, ?) = ? order by rowid`,
        )
        .all(mark, tenantId, prefix.length, prefix) as (Omit<RecordedEvent, 'payload'> & { payloadJson: string })[]
    ).map(({ payloadJson, ...event }) => ({ ...event, payload: JSON.parse(payloadJson) as Record<string, unknown> })),
  );
}

/** Remove the intent box's usage events recorded after a mark, in every tenant. */
function removeUsageEventsSince(mark: number): void {
  withWritableDb((db) => {
    db.prepare("delete from events where rowid > ? and action in ('intent.confirmed', 'intent.dismissed')").run(mark);
  });
}

/** The `where` of the errors row an intent engine outage writes, at most once every ten minutes per tenant. */
const ENGINE_UNAVAILABLE_ERROR = 'intent.engine_unavailable';

/** The tenant's errors rows for an intent engine outage. */
export function engineOutageErrors(tenantName: string): number {
  const tenantId = tenantIdOf(tenantName);
  return withDb(
    (db) =>
      (
        db.prepare('select count(*) as n from errors where tenant_id = ? and "where" = ?').get(tenantId, ENGINE_UNAVAILABLE_ERROR) as {
          n: number;
        }
      ).n,
  );
}

/** Only tests make the fake engine unavailable: their outage rows go, so the next run writes its own. */
function removeEngineOutageErrors(): void {
  withWritableDb((db) => {
    db.prepare('delete from errors where "where" = ?').run(ENGINE_UNAVAILABLE_ERROR);
  });
}

// ---------------------------------------------------------------------------
// Namesakes
// ---------------------------------------------------------------------------

/**
 * Written in front of a name part to set a seeded member aside. The lookup
 * matches a typed word against the start of each part of a name, so
 * "e2eibxAnna Holmberg" is no longer found by "anna". The marker is the whole
 * record of what was changed: taking it out of every name restores them, also
 * after a run that was killed before it could tidy up.
 */
const ASIDE = `${PREFIX}x`;

/** The members of a tenant, former ones left out, with a name part starting with this word. */
export function membersNamed(tenantName: string, word: string): { id: string; name: string }[] {
  const tenantId = tenantIdOf(tenantName);
  const start = word.toLowerCase();
  return withDb(
    (db) =>
      db.prepare("select id, name from members where tenant_id = ? and status <> 'former'").all(tenantId) as {
        id: string;
        name: string;
      }[],
  ).filter((member) => member.name.toLowerCase().split(/[\s-]+/).some((part) => part.startsWith(start)));
}

/**
 * Make the arranged members the only ones a word finds: the Gherkin says "Anna
 * Berg and Anna Holm are members" and expects those two to choose from, while
 * the seed has seven more Annas at Puls Träning, which is too many to offer.
 */
export function setNamesakesAside(tenantName: string, word: string): void {
  const seeded = membersNamed(tenantName, word).filter((member) => !member.id.includes(`_${PREFIX}_`));
  const starts = new RegExp(`(^|[\\s-])(?=${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'giu');
  withWritableDb((db) => {
    const rename = db.prepare('update members set name = ? where id = ?');
    for (const member of seeded) rename.run(member.name.replace(starts, `$1${ASIDE}`), member.id);
  });
}

/** Bring back every member a run set aside. Safe, and cheap, when there are none. */
export function restoreNamesakes(): void {
  withWritableDb((db) => {
    db.prepare('update members set name = replace(name, ?, ?) where instr(name, ?) > 0').run(ASIDE, '', ASIDE);
  });
}

// ---------------------------------------------------------------------------
// The fake intent engine
// ---------------------------------------------------------------------------

/** Mirrors `FakeIntentScript` in `src/integrations/intent/fake-engine.ts`. */
export interface FakeScript {
  readonly unavailable?: readonly ('decide' | 'read')[];
  readonly slowMs?: number;
  readonly answers?: readonly {
    /** The exact typed text, compared ignoring case and surrounding spaces. */
    readonly text: string;
    /** Question name (`intent`, `on_topic`, `<intent id>.<field id>`, `...mentioned`) to its answer. */
    readonly decide?: Readonly<Record<string, number | Readonly<Record<string, number>>>>;
    readonly read?: Readonly<Record<string, string | null>>;
  }[];
}

/** Script the fake intent engine for every ask this browser context makes from now on. */
export async function scriptFake(context: BrowserContext, script: FakeScript): Promise<void> {
  await context.addCookies([
    {
      name: FAKE_SCRIPT_COOKIE,
      value: encodeURIComponent(JSON.stringify(script)),
      domain: '127.0.0.1',
      path: '/app',
      httpOnly: true,
      secure: false,
      sameSite: 'Lax' as const,
    },
  ]);
}

// ---------------------------------------------------------------------------
// The fixture
// ---------------------------------------------------------------------------

export interface IntentBoxArrangements {
  flag(tenantName: string, on: boolean): void;
  /** Set one tenant setting. What it was, and the events of a change the test makes, are put back afterwards. */
  setting(tenantName: string, key: string, value: string): void;
  member(options: ArrangedMemberOptions): ArrangedMember;
  /** Nobody at the tenant has this email or name: removed now, and again when the test ends. */
  noMember(wanted: MemberWanted): void;
  /**
   * The tenant's first user of this role (the one `openAs` signs in) has never
   * used the intent box: they have not acknowledged the first-use notice.
   */
  neverUsed(role: string, tenantName: string): Persona;
  /** Only the arranged members match this word from now on. Defaults to Puls Träning. */
  onlyArrangedNamed(word: string, tenantName?: string): void;
  fake(script: FakeScript): Promise<void>;
}

export const test = base.extend<{ intentBox: IntentBoxArrangements; noticeAcknowledged: void }>({
  /**
   * Automatic, for every test built on this `test`: all tenant staff have
   * already acknowledged the first-use notice, so the box asks straight away.
   * Put back when the test ends. `intentBox.neverUsed()` undoes it for one user.
   */
  noticeAcknowledged: [
    async ({}, provide) => {
      const staff = acknowledgeNoticeForAllStaff();
      try {
        await provide();
      } finally {
        unacknowledgeNotice(staff);
      }
    },
    { auto: true },
  ],
  // Depends on `noticeAcknowledged` so that `neverUsed()` always runs after it.
  intentBox: async ({ context, noticeAcknowledged: _acknowledged }, provide) => {
    const flags = new Map<string, string | null>();
    const settings: { tenantId: string; key: string; value: string | null; events: string[] }[] = [];
    const members: string[] = [];
    // Every confirmed or dismissed intent card records a usage event: none of this test's stay behind.
    const usageMark = eventMark();
    const unwanted: MemberWanted[] = [];
    // A run that was killed may have left members set aside: put them back first.
    restoreNamesakes();
    removeEngineOutageErrors();
    try {
      await provide({
        flag(tenantName, on) {
          const tenantId = tenantIdOf(tenantName);
          if (!flags.has(tenantId)) flags.set(tenantId, readFlag(tenantId));
          writeFlag(tenantId, on ? 'true' : 'false');
        },
        setting(tenantName, key, value) {
          const tenantId = tenantIdOf(tenantName);
          if (!settings.some((s) => s.tenantId === tenantId && s.key === key)) {
            settings.push({ tenantId, key, value: settingOf(tenantName, key), events: settingEventIds(tenantId, key) });
          }
          writeSetting(tenantId, key, value);
        },
        member(options) {
          const member = arrangeMember(options);
          members.push(member.memberId);
          return member;
        },
        noMember(wanted) {
          unwanted.push(wanted);
          removeMembers(memberIdsOf(wanted));
        },
        neverUsed(role, tenantName) {
          const persona = personaFor(role, tenantName);
          unacknowledgeNotice([persona.userId]);
          return persona;
        },
        onlyArrangedNamed(word, tenantName = 'Puls Träning') {
          setNamesakesAside(tenantName, word);
        },
        fake: (script) => scriptFake(context, script),
      });
    } finally {
      removeUsageEventsSince(usageMark);
      removeEngineOutageErrors();
      restoreNamesakes();
      for (const wanted of unwanted) removeMembers(memberIdsOf(wanted));
      removeMembers(members);
      for (const [tenantId, value] of flags) {
        writeFlag(tenantId, value);
        removeFlagEvents(tenantId);
      }
      for (const { tenantId, key, value, events } of settings) {
        writeSetting(tenantId, key, value);
        const added = settingEventIds(tenantId, key).filter((id) => !events.includes(id));
        withWritableDb((db) => {
          for (const id of added) db.prepare('delete from events where id = ?').run(id);
        });
      }
    }
  },
});

// ---------------------------------------------------------------------------
// Shared steps
// ---------------------------------------------------------------------------

/** Sign in as the tenant's first user of a role and open a tenant page. */
export async function openAs(page: Page, context: BrowserContext, role: string, tenantName: string, path = '/app'): Promise<Persona> {
  const persona = personaFor(role, tenantName);
  await signIn(context, persona.userId);
  await page.goto(path);
  return persona;
}

export function intentBox(page: Page): Locator {
  return page.getByRole('textbox', { name: 'Intent box' });
}

/** Type in the intent box and wait until the answer for that text is on screen. */
export async function typeInIntentBox(page: Page, text: string): Promise<void> {
  const box = intentBox(page);
  await box.fill(text);
  await expectAnswered(page);
}

/** The box has an answer for what is typed now: nothing is pending. */
export async function expectAnswered(page: Page): Promise<void> {
  await expect(page.locator('[aria-busy]').filter({ has: intentBox(page) })).toHaveAttribute('aria-busy', 'false');
}

export function intentCards(page: Page): Locator {
  return page.getByRole('region', { name: 'Intent cards' }).getByRole('group');
}

/** The intent card for one intent, by the intent's name. */
export function intentCard(page: Page, name: string): Locator {
  return page.getByRole('group', { name, exact: true });
}

/** The chips a card offers to choose from, in order: the values that compete for a field. */
export function chipsOf(card: Locator): Locator {
  return card.locator('button[aria-pressed]');
}

/** Type more after what is already in the intent box, and wait for the answer to all of it. */
export async function typeAfterInIntentBox(page: Page, more: string): Promise<void> {
  const box = intentBox(page);
  await box.focus();
  await box.evaluate((input: HTMLInputElement) => input.setSelectionRange(input.value.length, input.value.length));
  await box.pressSequentially(more);
  await expectAnswered(page);
}

/** The tenant nav's items, in order. */
export async function navItems(page: Page): Promise<string[]> {
  return page.getByRole('banner').getByRole('navigation').getByRole('link').allTextContents();
}

/** The Freezes table on a member's page. */
export function freezesTable(page: Page): Locator {
  return page.locator('section').filter({ has: page.getByRole('heading', { name: 'Freezes', exact: true }) });
}

// ---------------------------------------------------------------------------
// Narrow screens (BCPLA-96)
// ---------------------------------------------------------------------------

/** One place per intent card below the box, in rank order: the card, or its title row while it is closed. */
export function cardSlots(page: Page): Locator {
  return page.getByRole('region', { name: 'Intent cards' }).locator('> div');
}

/** The closed intent cards of a desk tablet: a title row each, which opens the card on tap. */
export function titleRows(page: Page): Locator {
  return page.getByRole('region', { name: 'Intent cards' }).getByRole('button', { expanded: false });
}

/** Every intent card, open or closed, is as wide as the row of cards and lies below the one before it. */
export async function expectStackedInOneColumn(page: Page): Promise<void> {
  const region = await page.getByRole('region', { name: 'Intent cards' }).boundingBox();
  if (region === null) throw new Error('No intent cards on screen');
  const slots = cardSlots(page);
  let bottom = region.y;
  for (let index = 0; index < (await slots.count()); index++) {
    const box = await slots.nth(index).boundingBox();
    if (box === null) throw new Error(`Intent card ${index + 1} is not on screen`);
    expect(Math.round(box.x)).toBe(Math.round(region.x));
    expect(Math.round(box.width)).toBe(Math.round(region.width));
    expect(box.y).toBeGreaterThanOrEqual(bottom);
    bottom = box.y + box.height;
  }
}

/** The height in px of every control staff can touch in the intent cards that are open. */
export async function touchTargetHeights(page: Page): Promise<number[]> {
  const controls = page.getByRole('region', { name: 'Intent cards' }).locator('button:visible, input:visible, select:visible');
  const heights: number[] = [];
  for (const control of await controls.all()) heights.push((await control.boundingBox())?.height ?? 0);
  return heights;
}

/** A server action held at the network until the test lets it through. */
export interface HeldServerAction {
  /** Resolves once the first server action after `holdServerAction()` has been sent. */
  readonly arrived: Promise<void>;
  /** Sends the held server action on to the server. */
  release(): Promise<void>;
}

/**
 * Holds the next server action the page sends, such as Confirm's: Next.js
 * posts it to the page's own path with a `next-action` header. Every other
 * request passes. End the test with `page.unrouteAll({ behavior: 'ignoreErrors' })`.
 */
export async function holdServerAction(page: Page): Promise<HeldServerAction> {
  let held: Route | undefined;
  let arrive: () => void = () => undefined;
  const arrived = new Promise<void>((resolve) => (arrive = resolve));
  await page.route('**/app**', async (route) => {
    const request = route.request();
    if (held !== undefined || request.method() !== 'POST' || request.headers()['next-action'] === undefined) {
      await route.fallback();
      return;
    }
    held = route;
    arrive();
  });
  return {
    arrived,
    async release() {
      await held?.continue();
    },
  };
}
