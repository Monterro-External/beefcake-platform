import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CATALOGUE_INTENTS, VIEW_MAP, catalogueGaps, viewById } from '@/domain/intent-catalogue';
import { type MemberCandidate, INTENTS, buildQuestions, intentsFor } from '@/domain/intents';
import { type Permission, PERMISSIONS } from '@/lib/session';

const TENANT_APP = join(process.cwd(), 'src', 'app', '(tenant)', 'app');

/** Every page of the tenant surface on disk, as its route: `/app/members/[memberId]`. */
function tenantPages(dir: string = TENANT_APP): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory()) return tenantPages(join(dir, entry.name));
    if (entry.name !== 'page.tsx') return [];
    const folder = relative(TENANT_APP, dir).split(sep).filter((part) => part !== '');
    return [['/app', ...folder].join('/')];
  });
}

// The questions as they were before the catalogue moved to one file per entry
// (written from the code at feature/bcpla-101-measuring-the-intent-engine, c8f24c0).
const BEFORE = JSON.parse(
  readFileSync(join(process.cwd(), 'tests', 'unit', 'fixtures', 'intent-questions-before-catalogue.json'), 'utf8'),
) as Record<string, unknown>;

const CANDIDATES: MemberCandidate[] = [
  { memberId: 'mem_sara', name: 'Sara Lind', siteName: 'Solna', joinedYear: 2024 },
  { memberId: 'mem_saraq', name: 'Sara Lindqvist', siteName: 'Kista', joinedYear: 2021 },
];
const CHOICES = {
  sites: [{ value: 'sit_solna', label: 'Solna', criteria: 'The text names the site Solna.' }],
  plans: [{ value: 'pln_gold', label: 'Gold', criteria: 'The text names the plan Gold.' }],
};

describe('the questions sent to the decision model', () => {
  for (const role of ['owner', 'site_manager', 'front_desk']) {
    it(`are byte for byte the same as before for the ${role}`, () => {
      const questions = buildQuestions(intentsFor(role), CANDIDATES, INTENTS, CHOICES);
      expect(JSON.stringify(questions, null, 2)).toBe(JSON.stringify(BEFORE[role], null, 2));
    });
  }
});

describe('the intent catalogue', () => {
  it('lists the six intents in the order they had before', () => {
    expect(CATALOGUE_INTENTS.map((intent) => intent.id)).toEqual([
      'freeze-subscription',
      'change-setting',
      'register-member',
      'find-member',
      'show-subscription',
      'end-freeze',
    ]);
  });

  it('is what INTENTS is built from', () => {
    expect(INTENTS.map((intent) => intent.id)).toEqual(CATALOGUE_INTENTS.map((intent) => intent.id));
  });

  it('gives every intent a description and no when-sentence', () => {
    for (const intent of CATALOGUE_INTENTS) {
      expect(intent.description.length).toBeGreaterThan(0);
      expect(intent).not.toHaveProperty('when');
    }
  });

  it('names a view that exists for every intent', () => {
    for (const intent of CATALOGUE_INTENTS) {
      expect(viewById(intent.view), intent.id).toBeDefined();
    }
  });

  it('names the view where staff do each task today', () => {
    expect(Object.fromEntries(CATALOGUE_INTENTS.map((intent) => [intent.id, intent.view]))).toEqual({
      'freeze-subscription': 'member',
      'change-setting': 'settings',
      'register-member': 'new-member',
      'find-member': 'members',
      'show-subscription': 'member',
      'end-freeze': 'member',
    });
  });
});

describe('the view map', () => {
  it('has one view for each of the eleven tenant pages', () => {
    expect(VIEW_MAP.map((view) => [view.id, view.name, view.path])).toEqual([
      ['overview', 'Overview', '/app'],
      ['members', 'Members', '/app/members'],
      ['member', 'Member', '/app/members/[memberId]'],
      ['new-member', 'New member', '/app/members/new'],
      ['classes', 'Classes', '/app/classes'],
      ['class', 'Class', '/app/classes/[classId]'],
      ['payments', 'Payments', '/app/payments'],
      ['payment-run', 'Payment run', '/app/payments/[runId]'],
      ['access', 'Access', '/app/access'],
      ['reports', 'Reports', '/app/reports'],
      ['settings', 'Settings', '/app/settings'],
    ]);
  });

  it('gives every view a description and the area of the nav it sits in', () => {
    for (const view of VIEW_MAP) {
      expect(view.description.length, view.id).toBeGreaterThan(0);
    }
    expect(Object.fromEntries(VIEW_MAP.map((view) => [view.id, view.area]))).toEqual({
      overview: 'Overview',
      members: 'Members',
      member: 'Members',
      'new-member': 'Members',
      classes: 'Classes',
      class: 'Classes',
      payments: 'Payments',
      'payment-run': 'Payments',
      access: 'Access',
      reports: 'Reports',
      settings: 'Settings',
    });
  });

  it('gives every view the permission its page checks, or none where every staff role may open it', () => {
    const permissions: Record<string, Permission | null> = Object.fromEntries(
      VIEW_MAP.map((view) => [view.id, view.permission]),
    );
    expect(permissions).toEqual({
      overview: null,
      members: 'members.read',
      member: 'members.read',
      'new-member': 'members.write',
      classes: null,
      class: null,
      payments: 'payments.read',
      'payment-run': 'payments.read',
      access: 'access.read',
      reports: 'reports.read',
      settings: 'settings.read',
    });
    for (const permission of Object.values(permissions)) {
      if (permission !== null) expect(Object.keys(PERMISSIONS)).toContain(permission);
    }
  });

  it('finds a view by its id, and nothing for an id it does not have', () => {
    expect(viewById('payments')?.name).toBe('Payments');
    expect(viewById('bookings')).toBeUndefined();
  });
});

describe('the catalogue coverage check', () => {
  it('finds no gap between the view map and the tenant pages on disk', () => {
    expect(catalogueGaps(tenantPages())).toEqual({
      pagesWithoutView: [],
      viewsWithoutPage: [],
      intentsWithoutView: [],
      signpostsWithoutListView: [],
    });
  });

  it('fails on a tenant page without a view', () => {
    const gaps = catalogueGaps([...tenantPages(), '/app/bookings']);
    expect(gaps.pagesWithoutView).toEqual(['/app/bookings']);
  });

  it('fails on a view whose path matches no page', () => {
    const gaps = catalogueGaps(tenantPages().filter((page) => page !== '/app/access'));
    expect(gaps.viewsWithoutPage).toEqual(['access']);
  });

  it('fails on an intent that names a view that does not exist', () => {
    const [first] = CATALOGUE_INTENTS;
    const gaps = catalogueGaps(tenantPages(), VIEW_MAP, [{ ...first, view: 'bookings' }]);
    expect(gaps.intentsWithoutView).toEqual(['freeze-subscription']);
  });
});
