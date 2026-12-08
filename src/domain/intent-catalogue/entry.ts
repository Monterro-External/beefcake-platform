/**
 * The shape of an intent catalogue entry and of a view (ADR-0011,
 * docs/domain-glossary.md "Intent box"). Each entry is one file beside this
 * one; `index.ts` collects them. The shape borrows WebMCP's tool shape (name,
 * description, typed inputs, read-only for know intents) and nothing more.
 *
 * Pure data and types: no database, no clock, no vendor.
 */

export const INTENT_AREAS = [
  'Overview',
  'Members',
  'Classes',
  'Payments',
  'Access',
  'Reports',
  'Settings',
] as const;
export type IntentArea = (typeof INTENT_AREAS)[number];

export const INTENT_KINDS = ['do', 'know', 'change'] as const;
export type IntentKind = (typeof INTENT_KINDS)[number];

/** The roles that work on the tenant surface. Each intent lists the ones that may do it. */
export const INTENT_ROLES = ['owner', 'site_manager', 'front_desk'] as const;
export type IntentRole = (typeof INTENT_ROLES)[number];

export const FIELD_KINDS = ['member', 'choice', 'number', 'date', 'text', 'on_off'] as const;
export type FieldKind = (typeof FIELD_KINDS)[number];

/** One allowed value of a choice field, with the sentence telling the model what counts as it. */
export interface FieldOption {
  readonly value: string;
  readonly label: string;
  readonly criteria: string;
}

interface FieldBase {
  readonly id: string;
  readonly label: string;
  readonly required: boolean;
  /** Behind the intent card's More: there to change, seldom needed. */
  readonly more?: boolean;
}

/** What a tenant has that a choice field can offer as its values on every ask. */
export const CHOICE_SOURCES = ['sites', 'plans'] as const;
export type ChoiceSource = (typeof CHOICE_SOURCES)[number];
/** The tenant's own values per source, looked up for the ask. */
export type FieldChoices = Readonly<Partial<Record<ChoiceSource, readonly FieldOption[]>>>;

/** The typed details the generative model copies out of the text. */
export const TYPED_DETAILS = ['name', 'email', 'phone'] as const;
export type TypedDetail = (typeof TYPED_DETAILS)[number];

/** A member of the tenant, looked up from the typed words and offered as candidates. */
export interface MemberField extends FieldBase {
  readonly kind: 'member';
  /** The yes/no the model is asked to decide whether the text states this field at all. */
  readonly mentioned: string;
}

export interface ChoiceField extends FieldBase {
  readonly kind: 'choice';
  readonly mentioned: string;
  readonly options: readonly FieldOption[];
  /** The values are the tenant's own (its sites, its active plans) instead of `options`. */
  readonly optionsFrom?: ChoiceSource;
}

/** A whole number in a range, such as a length in months. */
export interface NumberField extends FieldBase {
  readonly kind: 'number';
  readonly mentioned: string;
  readonly min: number;
  readonly max: number;
  /** Shown after the value. Left out when the unit depends on another field. */
  readonly unit?: { readonly one: string; readonly other: string };
  /**
   * Read from the text as typed instead of being picked from min to max by the
   * decision model: for a range too wide to list, or one that depends on
   * another field. The model is only asked whether the text gives the number.
   */
  readonly asTyped?: boolean;
  /**
   * Not asked of the model: it starts at this many years before today's year,
   * as the registration form prefills a birth year, and staff change it.
   */
  readonly defaultsTo?: { readonly yearsBeforeToday: number };
}

/**
 * A calendar day. It starts at its default and staff change it. With
 * `mentioned` it is also a typed detail (AC6): a date typed in the text is read
 * as typed (`datesTyped()`), and the decision model is only asked whether the
 * text gives this day; filled at 0.85, otherwise at most a suggestion.
 */
export interface DateField extends FieldBase {
  readonly kind: 'date';
  readonly defaultsTo: 'today';
  readonly mentioned?: string;
}

/**
 * A typed detail: text no list holds, such as a name or an email address. The
 * generative model copies it out of the typed text and the decision model then
 * checks that the text states it. Never picked from options.
 */
export interface TextField extends FieldBase {
  readonly kind: 'text';
  readonly detail: TypedDetail;
  /** What the generative model is asked to copy out of the text. */
  readonly reads: string;
}

/** Yes or no. Not asked of the model: it starts at its default and staff change it. */
export interface OnOffField extends FieldBase {
  readonly kind: 'on_off';
  readonly defaultsTo: boolean;
}

export type IntentField = MemberField | ChoiceField | NumberField | DateField | TextField | OnOffField;

/**
 * What every entry of the intent catalogue has: all the decision model sees
 * when it chooses among the intents, the signposts and Something else.
 */
export interface CatalogueEntry {
  readonly id: string;
  /** The task, in the staff screens' words. */
  readonly name: string;
  /** What the decision model chooses on, with the name. It reads it literally. */
  readonly description: string;
}

/**
 * A signpost: a task staff do on the tenant surface that the intent box knows
 * of but builds no intent card for. It has no body (no fields, no roles), so
 * its view is a list view: never one member or one class.
 */
export interface SignpostEntry extends CatalogueEntry {
  /** The id of the list view where staff do this task (`VIEW_MAP`). */
  readonly view: string;
}

/** An intent: a catalogue entry with a body, which builds an intent card. */
export interface IntentDescription extends CatalogueEntry {
  /** The id of the view where staff do this task today (`VIEW_MAP`). */
  readonly view: string;
  readonly area: IntentArea;
  readonly kind: IntentKind;
  readonly roles: readonly IntentRole[];
  /** Required fields first. */
  readonly fields: readonly IntentField[];
}

/**
 * The permissions a tenant page checks before it shows itself, as named in
 * `PERMISSIONS` (src/lib/session.ts). A unit test keeps the two lists agreeing.
 */
export const VIEW_PERMISSIONS = [
  'members.read',
  'members.write',
  'payments.read',
  'access.read',
  'reports.read',
  'settings.read',
] as const;
export type ViewPermission = (typeof VIEW_PERMISSIONS)[number];

/** A view: one page of the tenant surface (docs/domain-glossary.md "View"). */
export interface ViewEntry {
  readonly id: string;
  /** As the nav or the page's own title shows it: the view link reads "Open <name>". */
  readonly name: string;
  readonly description: string;
  /** The page's route under the tenant surface, with Next's brackets for a parameter. */
  readonly path: string;
  readonly area: IntentArea;
  /** What the page checks, as the nav does; null when every staff role may open it. */
  readonly permission: ViewPermission | null;
  /**
   * The query parameter the page searches members by. A view link to it opens
   * searched for the words the member lookup matched (BCPLA-112).
   */
  readonly memberSearch?: string;
}
