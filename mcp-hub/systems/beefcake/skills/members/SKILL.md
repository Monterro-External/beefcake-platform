---
name: members
description: Find a member in Beefcake and read their subscription. Use first whenever staff name a member, and when they ask what plan a member is on, whether the subscription is frozen or ending, or until when the member is bound.
---

# Members and subscriptions in Beefcake

Beefcake is where the member lives. Every other system under the hub is asked
about a member by the Beefcake member id (`mem_…`), so start here.

## Find the member

1. Call `beefcake_find_member` with what staff typed: a name, part of a name,
   an email address, a phone number or a card id.
2. One match: use its `memberId`. Several: show the names with home site and
   year joined, and ask which one. Never pick for them.
3. Many matches come back as a count with no names. Ask for more of the name.
4. Former members are not found. Say so if staff expect one.

## Read the subscription

`beefcake_show_subscription` gives the plan, the price, the status and the
dates that matter. The status is one of:

- **pending**: not started yet.
- **active**: running and billed.
- **frozen**: paused today by a freeze; not billed while it lasts.
- **cancelling**: cancelled, still running until the notice ends.
- **ended**: over.

**Binding until** is the last day of the binding period; before it the member
cannot leave without paying it out.

Before notice is given, **notice period** is the gym's own, and **last day if
notice today** is when the subscription would end if staff gave notice now:
the later of the notice period and the binding period, to the end of the month
where the gym bills that way. Quote that day; do not work one out yourself.
Once notice is given, **notice ends** and **last day** are the stored ones.

## A change in Beefcake

Freezing a subscription, ending a freeze, registering a new member and changing
one of the gym's settings each have a tool that fills in a card for staff. Give
it what staff said and leave out what they did not say; a missing field is
theirs to fill in on the card. The card says what the change would do, or why
it cannot be done: quote that, do not work it out yourself. Nothing is changed
by filling a card in, and staff cannot confirm it from the chat yet, so say
that it is prepared, never that it is done.

## The whole picture

`member_overview` shows what every system holds about the member in one view.
Use it when staff ask what a member has with us, or before a cancellation.
