/**
 * Bombadil specification for BCPLA-85, the intent box on the tenant surface.
 *
 * Each export is a property named after the acceptance criterion it comes
 * from (bombadil/BCPLA-85.rules.md lists them with their source), or an action
 * generator. How to run it: bombadil/README.md.
 *
 * The extractor runs inside the browser and sees only the DOM; everything it
 * needs from the database comes from .generated/fixture.json, written by setup.
 */

import { always, eventually, next, now } from '@antithesishq/bombadil';
import { type Tree } from '@antithesishq/bombadil';
import { branch, leaf } from '@antithesishq/bombadil/actions';
import { type ActionTemplate, actions, extract, getFingerprint, registerCustomAction } from '@antithesishq/bombadil/browser';
import { clicks } from '@antithesishq/bombadil/browser/defaults/actions';
import fixture from './.generated/fixture.json';

export {
  noHttpErrorCodes,
  noUncaughtExceptions,
  noUnhandledPromiseRejections,
  noConsoleErrors,
} from '@antithesishq/bombadil/browser/defaults/properties';

// ---------------------------------------------------------------------------
// What the page shows
// ---------------------------------------------------------------------------

type Card = {
  name: string;
  open: boolean;
  confirm: 'none' | 'enabled' | 'disabled';
  /** Accept buttons, fields with chips and skeletons among the required fields: the ones not behind More. */
  accepts: number;
  chipFields: number;
  maxChips: number;
  skeletons: number;
  refusal: boolean;
  pinnedMember: string | null;
  memberValue: string | null;
  touched: boolean;
  typedDetails: string[];
  rows: number;
};

type Ui = {
  path: string;
  width: number;
  box: { visible: boolean; text: string; focused: boolean } | null;
  /** The text changed and its answer is not in yet: the cards shown are still the previous answer's. */
  busy: boolean;
  cards: Card[];
  memberIds: string[];
  nav: string[];
  junk: string[];
  lastClick: boolean;
  tapped: number;
  /** Names confirmed in a Register a new member card this run, lower case: members of this tenant now. */
  registered: string[];
};

const ui = extract((state): Ui => {
  const doc = state.document;
  const win = state.window as Window & {
    __bcTouched?: Record<string, boolean>;
    __bcConfirmed?: Record<string, boolean>;
    __bcTapped?: number;
    __bcListening?: boolean;
  };
  const visible = (element: Element | null): boolean =>
    element instanceof HTMLElement && element.offsetParent !== null && element.getClientRects().length > 0;

  // Which intent cards staff changed by hand, by card name: those may hold values the text lacks.
  win.__bcTouched ??= {};
  win.__bcConfirmed ??= {};
  win.__bcTapped ??= 0;
  if (!win.__bcListening) {
    win.__bcListening = true;
    const mark = (event: Event): void => {
      const target = event.target as Element | null;
      const group = target?.closest?.('[role="group"]');
      if (!event.isTrusted || !group) return;
      if (target instanceof HTMLButtonElement && /^(More|Less)$/.test(target.textContent?.trim() ?? '')) return;
      const name = group.querySelector('h3')?.textContent?.trim();
      if (!name) return;
      win.__bcTouched![name] = true;
      if (!(target instanceof HTMLButtonElement) || target.textContent?.trim() !== 'Confirm') return;
      win.__bcConfirmed![name] = true;
      // A member registered under a name only other tenants had is this tenant's member from now on.
      // Kept in sessionStorage, which a reload keeps; noted at Confirm, as the box may be cleared before the answer shows.
      if (name !== 'Register a new member') return;
      const typedName = Array.from(group.querySelectorAll('label'))
        .find((label) => label.querySelector('span')?.textContent?.trim() === 'Name')
        ?.querySelector('input')
        ?.value.trim()
        .toLowerCase();
      if (!typedName) return;
      const registered = JSON.parse(win.sessionStorage.getItem('bcRegistered') ?? '[]') as string[];
      win.sessionStorage.setItem('bcRegistered', JSON.stringify([...registered, typedName]));
    };
    // A closed card's title row, tapped where the cards stack: that card opens too (AC15).
    doc.addEventListener(
      'click',
      (event) => {
        const row = (event.target as Element | null)?.closest?.('[aria-label="Intent cards"] button[aria-expanded="false"]');
        if (event.isTrusted && row) win.__bcTapped = (win.__bcTapped ?? 0) + 1;
      },
      true,
    );
    doc.addEventListener('input', mark, true);
    doc.addEventListener('click', mark, true);
  }

  const input = doc.querySelector<HTMLInputElement>('input[aria-label="Intent box"]');
  const box = input ? { visible: visible(input), text: input.value, focused: doc.activeElement === input } : null;
  const busy = input?.closest('[aria-busy]')?.getAttribute('aria-busy') === 'true';
  if (box && box.text.trim() === '') {
    win.__bcTouched = {};
    win.__bcConfirmed = {};
    win.__bcTapped = 0;
  }

  const region = doc.querySelector('[role="region"][aria-label="Intent cards"]');
  const cards: Card[] = Array.from<Element>(region?.querySelectorAll('[role="group"]') ?? []).map((group) => {
    const name = group.querySelector('h3')?.textContent?.trim() ?? '';
    const buttons = Array.from(group.querySelectorAll('button'));
    const confirm = buttons.find((button) => button.textContent?.trim() === 'Confirm');
    // The fields behind More are the optional ones (Phone, Birth year, Issue an access card): Confirm does not
    // wait for them, and a suggestion there is left out of what Confirm saves (filledValues in src/domain/intents.ts).
    const required = (element: Element): boolean => element.closest('[id^="intent-"][id$="-more"]') === null;
    const chips = Array.from(group.querySelectorAll('button[aria-pressed]'));
    const chipParents = new Map<Element, number>();
    for (const chip of chips) if (chip.parentElement) chipParents.set(chip.parentElement, (chipParents.get(chip.parentElement) ?? 0) + 1);
    const change = buttons.find((button) => button.textContent?.trim() === 'Change');
    const member = group.querySelector<HTMLInputElement>('input[readonly]');
    // A typed detail: a text input that is filled, not a suggestion (those sit on a tint with Accept).
    const typedDetails = Array.from(group.querySelectorAll<HTMLInputElement>('input[type="text"]:not([readonly])'))
      .filter((field) => field.value.trim() !== '' && !field.closest('.bg-accent-soft'))
      .map((field) => field.value.trim());
    return {
      name,
      open: visible(group),
      confirm: confirm === undefined ? 'none' : confirm.disabled ? 'disabled' : 'enabled',
      accepts: buttons.filter((button) => required(button) && (button.getAttribute('aria-label') ?? '').startsWith('Accept ')).length,
      chipFields: Array.from(chipParents.keys()).filter(required).length,
      maxChips: Math.max(0, ...chipParents.values()),
      skeletons: Array.from(group.querySelectorAll('.animate-skeleton-pulse')).filter(required).length,
      // A refusal before Confirm; after Confirm a bad-toned callout is the action's answer (AS-10), not a refusal.
      refusal: group.querySelector('.border-bad-line') !== null && win.__bcConfirmed?.[name] !== true,
      pinnedMember: change && member ? member.value : null,
      memberValue: member ? member.value : null,
      touched: win.__bcTouched?.[name] === true,
      typedDetails,
      rows: group.querySelectorAll('ul li').length,
    };
  });

  const memberIds = Array.from(doc.querySelectorAll<HTMLAnchorElement>('a[href*="/app/members/"]'))
    .map((link) => /\/app\/members\/(mem_[^/?#]+)/.exec(link.getAttribute('href') ?? '')?.[1])
    .filter((id): id is string => id !== undefined);

  const nav = Array.from(doc.querySelectorAll('header nav a')).map((link) => link.textContent?.trim() ?? '');
  const text = doc.querySelector('main')?.innerText ?? doc.body?.innerText ?? '';
  const junk = text.match(/\bNaN\b|Invalid Date|\bundefined\b|\[object Object\]/g) ?? [];

  const lastClick = state.lastAction !== null && typeof state.lastAction === 'object' && 'Click' in state.lastAction;
  const registered = JSON.parse(win.sessionStorage.getItem('bcRegistered') ?? '[]') as string[];
  return {
    path: win.location.pathname,
    width: win.innerWidth,
    box,
    busy,
    cards,
    memberIds,
    nav,
    junk,
    lastClick,
    tapped: win.__bcTapped ?? 0,
    registered,
  };
});

const cards = (): Card[] => ui.current.cards;
const onTenantPage = (): boolean => ui.current.path.startsWith('/app');
const foreignMemberIds = new Set<string>(fixture.foreignMemberIds);
const foreignOnlyNames = new Set<string>(fixture.foreignOnlyNames.map((name) => name.toLowerCase()));

// ---------------------------------------------------------------------------
// Properties
// ---------------------------------------------------------------------------

/** AC4: at most three intent cards open below the box. */
export const AC4_atMostThreeCards = always(() => cards().length <= 3);

/** AC4: a card for an intent the user's role cannot do never opens (Change a setting is the owner's). */
export const AC4_noCardTheRoleCannotDo = always(
  () => fixture.role === 'owner' || !cards().some((card) => card.name === 'Change a setting'),
);

/** AC5: at most 3 candidate chips per field. */
export const AC5_atMostThreeChipsPerField = always(() => cards().every((card) => card.maxChips <= 3));

/** AC5: Confirm stays disabled until every required field is filled, and never accepts a suggestion for one. */
export const AC5_confirmOnlyWhenComplete = always(() =>
  cards().every(
    (card) => card.confirm !== 'enabled' || (card.accepts === 0 && card.chipFields === 0 && card.skeletons === 0),
  ),
);

/** AC5 (AS-6): a member chosen by hand stays when more text is typed; only a click (Change, a chip) lets go of it. */
export const AC5_pinnedMemberStays = always(() => {
  const before = new Map(cards().map((card) => [card.name, card.pinnedMember] as const));
  return next(
    () =>
      ui.current.lastClick ||
      ui.current.cards.every((card) => {
        const was = before.get(card.name);
        return was == null || card.memberValue === null || card.memberValue === was;
      }),
  );
});

/**
 * AC6: a typed detail is filled only when it appears in the text; otherwise it is at most a suggestion.
 * While the answer to changed text is on its way the box keeps the previous cards, so it is checked once it is in.
 */
export const AC6_typedDetailsComeFromTheText = always(() => {
  if (ui.current.busy) return true;
  const typed = (ui.current.box?.text ?? '').toLowerCase().replace(/\s+/g, ' ');
  return cards().every(
    (card) => card.touched || card.typedDetails.every((value) => typed.includes(value.toLowerCase().replace(/\s+/g, ' '))),
  );
});

/** AC7, AC12 (AS-2, AS-16): a card that shows a refusal offers no Confirm. */
export const AC7_refusalHasNoConfirm = always(() => cards().every((card) => !card.refusal || card.confirm === 'none'));

/** AC10: the Find a member card shows at most 10 matches. */
export const AC10_findShowsAtMostTen = always(() =>
  cards().every((card) => card.name !== 'Find a member' || card.rows <= 10),
);

/** AC13 (AS-7): deleting all the text closes every card, and none comes back while the box stays empty. */
export const AC13_emptyTextClosesCards = always(
  now(() => ui.current.box !== null && ui.current.box.text.trim() === '').implies(
    eventually(() => cards().length === 0).within(2, 'seconds'),
  ),
);

/** AC15 (AS-25): below 768 px the intent box is hidden. */
export const AC15_hiddenBelow768 = always(() => ui.current.width >= 768 || !ui.current.box?.visible);

/** AC15 (AS-24): from 768 to 1023 px only the first card is open, and each other one only once its title row is tapped. */
export const AC15_onlyFirstOpenOnTablet = always(
  () =>
    ui.current.width < 768 ||
    ui.current.width >= 1024 ||
    cards().filter((card) => card.open).length <= 1 + ui.current.tapped,
);

/** AC16: a tenant sees only its own members: no member link on the page is another tenant's member. */
export const AC16_noOtherTenantsMembersLinked = always(() => ui.current.memberIds.every((id) => !foreignMemberIds.has(id)));

/**
 * AC16: a card's member field never shows a name that only another tenant's members have, unless the run
 * registered a member of that name at this tenant.
 */
export const AC16_noOtherTenantsMembersInCards = always(() =>
  cards().every((card) => {
    const shown = card.memberValue?.trim().toLowerCase();
    return shown === undefined || !foreignOnlyNames.has(shown) || ui.current.registered.includes(shown);
  }),
);

/** AC21 (AS-26): with the box on, the front desk's nav is Overview, Members, Classes and Access. */
export const AC21_navAsToday = always(
  () =>
    fixture.role !== 'front_desk' ||
    !onTenantPage() ||
    ui.current.nav.join(',') === 'Overview,Members,Classes,Access',
);

/** Every page: no NaN, Invalid Date, undefined or [object Object] in the text (ADR-0002, ADR-0005). */
export const noBrokenValues = always(() => ui.current.junk.length === 0);

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

const BACKSPACE = 8;
const TAB = 9;
const ENTER = 13;
const escape = (text: string): string => text.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');

const clearIntentBox = registerCustomAction('clearIntentBox', async (document, page) => {
  const window = page as unknown as typeof globalThis;
  const input = document.querySelector<HTMLInputElement>('input[aria-label="Intent box"]');
  if (!input) return;
  // React's controlled input: set the value through the native setter, then tell React.
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, '');
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
});

const focusIntentBox = extract((state) => {
  const input = state.document.querySelector('input[aria-label="Intent box"]');
  if (!(input instanceof HTMLElement) || input.offsetParent === null) return null;
  const rect = input.getBoundingClientRect();
  if (rect.top < 0 || rect.bottom > state.window.innerHeight) return null;
  return { fingerprint: getFingerprint(input), point: { x: rect.left + 20, y: rect.top + rect.height / 2 } };
});

/** Buttons, chips, selects and links inside the intent cards, as click targets. */
const cardTargets = extract((state) =>
  Array.from<Element>(
    state.document.querySelectorAll(
      '[role="region"][aria-label="Intent cards"] button:not([disabled]), [role="region"][aria-label="Intent cards"] a, [role="region"][aria-label="Intent cards"] select',
    ),
  )
    .filter((element) => element instanceof HTMLElement && element.offsetParent !== null)
    .map((element) => {
      const rect = element.getBoundingClientRect();
      return { fingerprint: getFingerprint(element), point: { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } };
    })
    // Only what is on screen: a point above or beside the viewport cannot be clicked.
    .filter(({ point }) => point.x >= 0 && point.y >= 0 && point.x < state.window.innerWidth && point.y < state.window.innerHeight),
);

/** Into an empty, focused intent box, type one phrase; click the box first when it is not focused. */
const phraseTemplates = (): ActionTemplate[] => {
  const box = ui.current.box;
  const target = focusIntentBox.current;
  if (box === null || target === null || box.text !== '') return [];
  if (!box.focused) return [{ Click: target }];
  return fixture.phrases.map((phrase) => ({ TypeText: { text: { Regexp: escape(phrase) } } }));
};

/** Change what is typed: append more, delete a character, clear it all, Tab and Enter. */
const editTemplates = (): ActionTemplate[] => {
  const box = ui.current.box;
  const target = focusIntentBox.current;
  if (box === null || target === null || box.text === '') return [];
  if (!box.focused) return [{ Click: target }, clearIntentBox()];
  return [
    { TypeText: { text: { Regexp: escape(' 2 months') } } },
    { PressKey: { code: BACKSPACE } },
    { PressKey: { code: TAB } },
    { PressKey: { code: ENTER } },
    clearIntentBox(),
  ];
};

const RESIZES: ActionTemplate[] = [
  { SetViewport: { width: 1280, height: 800 } },
  { SetViewport: { width: 800, height: 1024 } },
  { SetViewport: { width: 600, height: 900 } },
];

/** A weighted choice between groups; a group is a list of equally likely templates or a whole tree. */
const choose = (options: [number, ActionTemplate[] | Tree<ActionTemplate>][]): Tree<ActionTemplate> =>
  branch(
    options
      .filter(([, group]) => !Array.isArray(group) || group.length > 0)
      .map(([weight, group]) => [
        weight,
        Array.isArray(group) ? branch(group.map((template) => [1, leaf(template)] as [number, Tree<ActionTemplate>])) : group,
      ]),
  );

/**
 * What to do next, by what is on screen: with intent cards up, mostly act on
 * them (Confirm, Accept, a chip, Change, More, a link, a select); with the box
 * empty, mostly type a phrase; while an answer is on its way, mostly wait.
 * Now and then anything else on the page, a new width (AC15) or a reload.
 * No Back: from the first page it leaves the site and the run never returns.
 */
export const explore = actions((): Tree<ActionTemplate> => {
  const box = ui.current.box;
  const rare: [number, ActionTemplate[] | Tree<ActionTemplate>][] = [
    [5, clicks.generate()],
    [3, RESIZES],
    [2, ['Reload']],
  ];
  if (cards().length > 0) {
    const targets = cardTargets.current.map((target): ActionTemplate => ({ Click: target }));
    return choose([[80, targets], [20, editTemplates()], [10, ['Wait']], ...rare]);
  }
  if (box !== null && box.text === '') return choose([[80, phraseTemplates()], [10, ['Wait']], ...rare]);
  return choose([[40, ['Wait']], [30, editTemplates()], ...rare]);
});
