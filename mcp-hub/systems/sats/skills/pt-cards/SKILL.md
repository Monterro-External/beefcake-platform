---
name: pt-cards
description: Answer questions about a member's personal-training session cards and PT bookings in Sats. Use when staff ask what a member has left, what is booked, or what a member loses by cancelling.
---

# Personal-training cards in Sats

Sats is an acquired gym system in harvest mode. Personal-training (PT) session
cards and PT bookings exist only there; the member's subscription lives in
Beefcake.

## Words

- **Session card**: a prepaid pack of PT sessions. It has a size and a last
  valid day. `left` is the sessions not yet held, booked ones included;
  `booked` says how many of those are booked; `freeToBook` is the rest. A
  session leaves the card when it is held, not when it is booked.
- **PT booking**: one booked session with a trainer, on a card.

## How to answer

1. Find the member in Beefcake first. Every Sats tool takes the Beefcake member
   id (`mem_…`); never ask staff for a Sats customer number.
2. Call `sats_list_pt_cards` for what is left, `sats_list_pt_bookings` for what
   is booked.
3. Say where each fact comes from: "In Sats: 6 of 10 sessions left, 2 of them
   booked, valid to 31 March 2027".
4. A member with no link to Sats has no PT cards. Say that, not "not found".

## Booking and cancelling

You never book or cancel yourself; staff confirm every change in the member
overview. When staff ask for one:

1. Settle what is needed first. For a booking: the day and the time (ask when
   "tomorrow" is unclear near midnight, or no time was given). The trainer on
   the card is used unless staff name another.
2. Call `prepare_sats_book_pt_session` or `prepare_sats_cancel_pt_booking`.
   Nothing is changed: the overview opens with it filled in.
3. Tell staff it is ready in the overview and what pressing the button will do.
   Do not say it is done.

Staff can also cancel a booking directly with the button on its row.

## When a member cancels

A cancellation in Beefcake does not touch Sats. Tell staff what stays behind:
sessions left on a card and bookings after the last day of the subscription.
Changes to a card itself are made in Sats.
