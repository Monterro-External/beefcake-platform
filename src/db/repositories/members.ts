import { type SQL, and, asc, count, desc, eq, inArray, ne, or, sql } from 'drizzle-orm';
import {
  type ExactWord,
  type MemberCandidate,
  MAX_MEMBER_CANDIDATES,
  lookupTerms,
  wordsMatching,
} from '@/domain/intents';
import { type Member, members, sites, subscriptions } from '../schema';
import { type TenantScope, guard, guardOne } from './scope';

export interface MemberLookup {
  /** How many members the typed words point at. */
  readonly total: number;
  /** Those members by name, or none when there are more than `limit`. */
  readonly candidates: MemberCandidate[];
  /**
   * The typed words that point at them, in the order typed: "find sara lind" is
   * "sara lind". What Find a member searches the Members list for. Empty when
   * no word points at a member.
   */
  readonly search: string;
}

/**
 * The intent box's lookup: which members the typed words point at. A word
 * matches a member when it starts any part of their name, ignoring case; with
 * several words, the members matching the most of them are the result, so a
 * second word narrows the first. A word that looks like an email, a phone
 * number or a card id is matched exactly on that column instead, and when one
 * is a member's, that member is the result. Former members are left out.
 *
 * More than `limit` matches gives the count and no candidates: staff are asked
 * to type more of the name, and nobody is offered to the decision model. A
 * candidate carries the name, the home site's name and the year joined, which
 * is all the model is ever sent about a member.
 */
export function lookUpMembers(
  scope: TenantScope,
  text: string,
  limit: number = MAX_MEMBER_CANDIDATES,
): MemberLookup {
  const { words, exact } = lookupTerms(text);
  const byExactWord = membersWithExactly(scope, exact);
  if (byExactWord !== null) return lookedUp(scope, byExactWord.memberIds, byExactWord.search, limit);
  if (words.length === 0) return NOBODY;

  // Every name of the tenant is read and matched here, not in SQL. Measured at
  // Nordic Fitness Group full scale (23,500 members): a `fold_case(name) like`
  // per word and name part took 108 ms for a 13-word text, because the case
  // fold runs once per pattern and row; reading the names takes a few
  // milliseconds whatever was typed, with no index to keep.
  const names = guard(
    scope,
    'members',
    scope.db
      .select({ tenantId: members.tenantId, memberId: members.id, name: members.name })
      .from(members)
      .where(and(eq(members.tenantId, scope.tenantId), ne(members.status, 'former')))
      .all(),
  );

  let most = 0;
  let best: { memberId: string; name: string }[] = [];
  for (const row of names) {
    const matched = wordsMatching(row.name, words);
    if (matched === 0 || matched < most) continue;
    if (matched > most) {
      most = matched;
      best = [];
    }
    best.push(row);
  }
  if (best.length === 0) return NOBODY;

  // The words that found them, each as the spelling that did: "annas" as "anna".
  const search = words
    .map((spellings) => spellings.find((word) => best.some((row) => wordsMatching(row.name, [[word]]) > 0)))
    .filter((word) => word !== undefined)
    .join(' ');
  return lookedUp(scope, best.map((row) => row.memberId), search, limit);
}

const NOBODY: MemberLookup = { total: 0, candidates: [], search: '' };

/**
 * The members a typed email, phone number or card id belongs to, matched on the
 * whole value and never on a part of it. Null when no such word was typed or
 * none of them is a member's. Former members are left out, as by name.
 */
function membersWithExactly(
  scope: TenantScope,
  exact: readonly ExactWord[],
): { memberIds: string[]; search: string } | null {
  if (exact.length === 0) return null;
  const valuesOf = (kind: ExactWord['kind']) => exact.filter((word) => word.kind === kind).map((word) => word.value);
  const emails = valuesOf('email');
  const phones = valuesOf('phone');
  const cardIds = valuesOf('card');
  const rows = guard(
    scope,
    'members',
    scope.db
      .select({
        tenantId: members.tenantId,
        memberId: members.id,
        email: members.email,
        phone: members.phone,
        cardId: members.cardId,
      })
      .from(members)
      .where(
        and(
          eq(members.tenantId, scope.tenantId),
          ne(members.status, 'former'),
          or(
            emails.length === 0 ? undefined : inArray(sql`fold_case(${members.email})`, emails),
            phones.length === 0 ? undefined : inArray(members.phone, phones),
            cardIds.length === 0 ? undefined : inArray(sql`fold_case(coalesce(${members.cardId}, ''))`, cardIds),
          ),
        ),
      )
      .all(),
  );
  if (rows.length === 0) return null;
  const found = exact.filter((word) =>
    rows.some((row) => [row.email.toLowerCase(), row.phone, row.cardId?.toLowerCase()].includes(word.value)),
  );
  return { memberIds: rows.map((row) => row.memberId), search: found.map((word) => word.value).join(' ') };
}

/** The lookup's answer for the members found: candidates when few enough, else the count alone. */
function lookedUp(scope: TenantScope, matchingIds: readonly string[], search: string, limit: number): MemberLookup {
  if (matchingIds.length > limit) return { total: matchingIds.length, candidates: [], search };

  const matching = guard(
    scope,
    'members',
    scope.db
      .select({
        tenantId: members.tenantId,
        memberId: members.id,
        name: members.name,
        homeSiteId: members.homeSiteId,
        joinedOn: members.joinedOn,
      })
      .from(members)
      .where(and(eq(members.tenantId, scope.tenantId), inArray(members.id, [...matchingIds])))
      .orderBy(asc(members.name), asc(members.id))
      .all(),
  );

  const siteRows = guard(
    scope,
    'sites',
    scope.db
      .select({ id: sites.id, name: sites.name, tenantId: sites.tenantId })
      .from(sites)
      .where(eq(sites.tenantId, scope.tenantId))
      .all(),
  );
  const siteNames = new Map(siteRows.map((site) => [site.id, site.name]));
  return {
    total: matching.length,
    candidates: matching.map((row) => toCandidate(row, siteNames.get(row.homeSiteId) ?? 'Unknown site')),
    search,
  };
}

function toCandidate(
  row: { memberId: string; name: string; joinedOn: string },
  siteName: string,
): MemberCandidate {
  return { memberId: row.memberId, name: row.name, siteName, joinedYear: Number(row.joinedOn.slice(0, 4)) };
}

/**
 * One member as a candidate, for a value staff picked by hand. Null for a
 * former member or one of another tenant, exactly as the lookup leaves them out.
 */
export function memberCandidate(scope: TenantScope, memberId: string): MemberCandidate | null {
  const member = getMember(scope, memberId);
  if (member === null || member.status === 'former') return null;
  const site = guardOne(
    scope,
    'sites',
    scope.db
      .select({ name: sites.name, tenantId: sites.tenantId })
      .from(sites)
      .where(and(eq(sites.tenantId, scope.tenantId), eq(sites.id, member.homeSiteId)))
      .get(),
  );
  return toCandidate(
    { memberId: member.id, name: member.name, joinedOn: member.joinedOn },
    site?.name ?? 'Unknown site',
  );
}

export interface MemberFilter {
  readonly search?: string;
  readonly siteId?: string;
  readonly status?: Member['status'];
  readonly limit?: number;
  readonly offset?: number;
}

/**
 * The filter conditions, built once and used by both the page of rows and the
 * count. Building them twice is how a list ends up saying "1,369 matching" over
 * eight search results.
 */
function memberConditions(scope: TenantScope, filter: MemberFilter) {
  const conditions = [eq(members.tenantId, scope.tenantId)];
  if (filter.siteId !== undefined) conditions.push(eq(members.homeSiteId, filter.siteId));
  if (filter.status !== undefined) conditions.push(eq(members.status, filter.status));
  const match = memberSearchCondition(filter.search);
  if (match !== undefined) conditions.push(match);
  return conditions;
}

/**
 * The member search rule: a case-insensitive substring of the name, email,
 * phone or card number. The term is trimmed; a term of only spaces is no
 * search and gives `undefined`. Shared by the member list and the open-dunning
 * report so "found" means the same on both screens. Case is folded with
 * `fold_case()` (see `openDatabase()`), not SQLite's ASCII-only `lower()`, so
 * Å, Ä, Ö, Ø and Æ match in either case.
 */
export function memberSearchCondition(search: string | undefined): SQL | undefined {
  if (search === undefined || search.trim().length === 0) return undefined;
  // `%`, `_` and `\` are matched as themselves, never as LIKE wildcards.
  const term = `%${search.trim().toLowerCase().replace(/[\\%_]/g, '\\$&')}%`;
  const contains = (value: SQL | typeof members.phone) => sql`${value} like ${term} escape '\\'`;
  return or(
    contains(sql`fold_case(${members.name})`),
    contains(sql`fold_case(${members.email})`),
    contains(members.phone),
    contains(sql`fold_case(coalesce(${members.cardId}, ''))`),
  );
}

export function listMembers(scope: TenantScope, filter: MemberFilter = {}): Member[] {
  return guard(
    scope,
    'members',
    scope.db
      .select()
      .from(members)
      .where(and(...memberConditions(scope, filter)))
      .orderBy(asc(members.name))
      .limit(filter.limit ?? 50)
      .offset(filter.offset ?? 0)
      .all(),
  );
}

export function countMembers(
  scope: TenantScope,
  filter: Omit<MemberFilter, 'limit' | 'offset'> = {},
): number {
  const row = scope.db
    .select({ n: count() })
    .from(members)
    .where(and(...memberConditions(scope, filter)))
    .get();
  return row?.n ?? 0;
}

export function getMember(scope: TenantScope, memberId: string): Member | null {
  return guardOne(
    scope,
    'members',
    scope.db
      .select()
      .from(members)
      .where(and(eq(members.tenantId, scope.tenantId), eq(members.id, memberId)))
      .get(),
  );
}

export function findByCard(scope: TenantScope, cardId: string): Member | null {
  return guardOne(
    scope,
    'members',
    scope.db
      .select()
      .from(members)
      .where(and(eq(members.tenantId, scope.tenantId), eq(members.cardId, cardId)))
      .get(),
  );
}

export interface MemberWithSite {
  readonly member: Member;
  readonly siteName: string;
}

export function listMembersWithSite(scope: TenantScope, filter: MemberFilter = {}): MemberWithSite[] {
  const rows = listMembers(scope, filter);
  const siteRows = scope.db
    .select({ id: sites.id, name: sites.name, tenantId: sites.tenantId })
    .from(sites)
    .where(eq(sites.tenantId, scope.tenantId))
    .all();
  guard(scope, 'sites', siteRows);
  const names = new Map(siteRows.map((s) => [s.id, s.name]));
  return rows.map((member) => ({ member, siteName: names.get(member.homeSiteId) ?? 'Unknown site' }));
}

export function updateMemberStatus(
  scope: TenantScope,
  memberId: string,
  status: Member['status'],
): void {
  scope.db
    .update(members)
    .set({ status })
    .where(and(eq(members.tenantId, scope.tenantId), eq(members.id, memberId)))
    .run();
}

/** Members with no subscription row at all. Used by the onboarding runbook. */
export function membersWithoutSubscription(scope: TenantScope, limit = 100): Member[] {
  return guard(
    scope,
    'members',
    scope.db
      .select({
        id: members.id,
        tenantId: members.tenantId,
        homeSiteId: members.homeSiteId,
        name: members.name,
        email: members.email,
        phone: members.phone,
        status: members.status,
        cardId: members.cardId,
        birthYear: members.birthYear,
        joinedOn: members.joinedOn,
        createdAt: members.createdAt,
      })
      .from(members)
      .leftJoin(subscriptions, eq(subscriptions.memberId, members.id))
      .where(and(eq(members.tenantId, scope.tenantId), sql`${subscriptions.id} is null`))
      .orderBy(desc(members.joinedOn))
      .limit(limit)
      .all(),
  );
}
