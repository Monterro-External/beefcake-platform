import type { SignpostEntry } from '../entry';

export const BOOK_CLASS = {
  id: 'book-class',
  name: 'Book a class',
  description:
    'Staff want to book a member on a class, or cancel or move a booking: a place on spinning, yoga or another class on a given day. A full class puts the member on the waitlist. Staff may write: sv "boka", "kölistan"; no "book", "ventelisten"; fi "varaa", "jonoon"; da "book", "ventelisten"; en "book", "waitlist".',
  view: 'classes',
} as const satisfies SignpostEntry;
