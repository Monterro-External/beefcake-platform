/**
 * Dates typed in the intent box, read as staff typed them (AC6).
 *
 * A date is a typed detail: it is never picked or corrected by a model. What
 * stands in the text is read here, literally, in two forms: an ISO date
 * (`2026-12-15`) and a day with a month name (`15 december`, `december 15`,
 * `15 dec`, `15 december 2027`), in English or the Scandinavian languages. A
 * year typed after the month is the year read. A day and a month with no year
 * is the next such day from today, so a freeze typed as starting
 * "15 december" on 20 December starts a year on. A day the month does not
 * have (31 November, 29 February outside a leap year) is no date.
 *
 * Pure: today is passed in.
 */

import { type PlainDate, isPlainDate, plainDate } from './dates';

/** Month names and their usual short forms, English, Swedish, Norwegian and Danish. */
const MONTHS: Readonly<Record<string, number>> = {
  january: 1, jan: 1, januari: 1, januar: 1,
  february: 2, feb: 2, februari: 2, februar: 2,
  march: 3, mar: 3, mars: 3, marts: 3,
  april: 4, apr: 4,
  may: 5, maj: 5, mai: 5,
  june: 6, jun: 6, juni: 6,
  july: 7, jul: 7, juli: 7,
  august: 8, aug: 8, augusti: 8,
  september: 9, sep: 9, sept: 9,
  october: 10, oct: 10, oktober: 10, okt: 10,
  november: 11, nov: 11,
  december: 12, dec: 12, desember: 12,
};

const MONTH = `(${Object.keys(MONTHS).sort((a, b) => b.length - a.length).join('|')})`;
const DAY = '(\\d{1,2})(?:st|nd|rd|th|e|\\.|:e)?';
const NOT_INSIDE_BEFORE = '(?<![\\p{L}\\p{N}-])';
const NOT_INSIDE_AFTER = '(?![\\p{L}\\p{N}])';
const YEAR = '(?:,? (\\d{4}))?';

const ISO = new RegExp(`${NOT_INSIDE_BEFORE}(\\d{4})-(\\d{2})-(\\d{2})${NOT_INSIDE_AFTER}`, 'gu');
const DAY_MONTH = new RegExp(`${NOT_INSIDE_BEFORE}${DAY} ${MONTH}\\.?${YEAR}${NOT_INSIDE_AFTER}`, 'giu');
const MONTH_DAY = new RegExp(`${NOT_INSIDE_BEFORE}${MONTH} ${DAY}${YEAR}${NOT_INSIDE_AFTER}`, 'giu');

/** Years ahead a day and month without a year may land in: far enough for the next 29 February. */
const YEARS_AHEAD = 4;

/** The next `day` of `month` on or after today, or null when no year in reach has it. */
function nextOccurrence(month: number, day: number, today: PlainDate): PlainDate | null {
  const thisYear = Number(today.slice(0, 4));
  for (let year = thisYear; year <= thisYear + YEARS_AHEAD; year += 1) {
    const candidate = plainDate(year, month, day);
    if (isPlainDate(candidate) && candidate >= today) return candidate;
  }
  return null;
}

/** The dates typed in the text, in the order they stand, each once. */
export function datesTyped(text: string, today: PlainDate): PlainDate[] {
  const found: { at: number; date: PlainDate }[] = [];
  for (const match of text.matchAll(ISO)) {
    const value = `${match[1]}-${match[2]}-${match[3]}`;
    if (isPlainDate(value)) found.push({ at: match.index, date: value });
  }
  const dayAndMonth = (
    at: number,
    day: string | undefined,
    month: string | undefined,
    year: string | undefined,
  ): void => {
    const monthNumber = MONTHS[(month ?? '').toLowerCase()];
    if (monthNumber === undefined || day === undefined) return;
    if (year !== undefined) {
      const typed = plainDate(Number(year), monthNumber, Number(day));
      if (isPlainDate(typed)) found.push({ at, date: typed });
      return;
    }
    const date = nextOccurrence(monthNumber, Number(day), today);
    if (date !== null) found.push({ at, date });
  };
  for (const match of text.matchAll(DAY_MONTH)) dayAndMonth(match.index, match[1], match[2], match[3]);
  for (const match of text.matchAll(MONTH_DAY)) dayAndMonth(match.index, match[2], match[1], match[3]);
  return [...new Set(found.sort((a, b) => a.at - b.at).map(({ date }) => date))];
}

/** Any day from which every typed day and month has a next occurrence: 2000 is a leap year. */
const ANY_DAY = plainDate(2000, 1, 1);

/** Whether a date stands in the text at all, whatever today is. */
export function holdsTypedDate(text: string): boolean {
  return datesTyped(text, ANY_DAY).length > 0;
}
