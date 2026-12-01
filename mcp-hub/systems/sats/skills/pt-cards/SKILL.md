---
name: pt-cards
description: Answer questions about a member's personal-training session cards and PT bookings in Sats. Use when staff ask what a member has left, what is booked, or what a member loses by cancelling.
---

# Personal-training cards in Sats

Sats is an acquired gym system in harvest mode. Personal-training (PT) session
cards and PT bookings exist only there; the member's subscription lives in
Beefcake.

## Words

- **Session card**: a prepaid pack of PT sessions. It has a size, sessions left
  and a last valid day.
- **PT booking**: one booked session with a trainer, drawn from a card.

## How to answer

1. Find the member in Beefcake first. Every Sats tool takes the Beefcake member
   id (`mem_…`); never ask staff for a Sats customer number.
2. Call `sats_list_pt_cards` for what is left, `sats_list_pt_bookings` for what
   is booked.
3. Say where each fact comes from: "In Sats: 6 of 10 sessions left, valid to
   31 March".
4. A member with no link to Sats has no PT cards. Say that, not "not found".

## When a member cancels

A cancellation in Beefcake does not touch Sats. Tell staff what stays behind:
sessions left on a card and bookings after the last day of the subscription.
Sats is read-only from here; changes to a card are made in Sats.
