# Domain glossary

The words we use for things, and what they mean precisely. Support, product and
engineering all use this list, so if a term here does not match what a customer
calls it, fix the term rather than translating in your head.

`docs/agents/rules.md` has the short version. This is the one with the edge cases.

## The three layers

```
Beefcake (vendor)  →  tenant (gym operator)  →  member (the operator's customer)
```

**Beefcake** is us. We have staff, not members. A Beefcake employee in the
database has role `beefcake_admin` and no `tenant_id`.

**Tenant** is a gym operator: our paying customer, one row in `tenants`. Carries
a country, a currency, a locale and a segment. Everything a tenant owns has that
tenant's id on it. Operators call themselves "the chain", "the club" or just
their own name; in code and in tickets they are the tenant.

**Operator** is the same party as the tenant, in the commercial register: who we
sell to, what the market looks like, what a customer is worth. Strategy and sales
material say operator. Anything a ticket, a spec or the code says about the party
says tenant, and a ticket written in the commercial register fails the grill's
vocabulary check.

**Member** is the operator's customer, the person who trains. A member belongs to
exactly one tenant and has one home site. Members never see the word tenant.
A member who has left is **former**, shown as *Archived*; their history stays.

A member signs in to the member app as a **user** with role `member`, linked to
exactly one member. The user is the sign-in; the member is the customer record.
Say member for the person, user only for the sign-in.

The distinction matters when something goes wrong, because the pain travels
upwards: a bug hurts a member, the site manager hears about it at the desk, the
owner calls our support, and repeated pain churns the tenant.

## Segments

| Segment | Count | Shape | Behaviour |
|---|---|---|---|
| `long_tail` | ~250 | One site, 300 to 900 members | Low ARR each, quick to raise a ticket, quick to leave |
| `mid` | ~80 | 2 to 5 sites, 1,000 to 3,500 members | Cares about multi-site reporting |
| `key_account` | 10 | 6 to 15 sites, up to 22,000 members | ~35% of ARR, has a finance team that checks our numbers |

**Plan tier** (`starter`, `growth`, `enterprise`) is what a tenant pays Beefcake.
It is ours, not something the tenant sells: say plan tier, never just plan, which
is the tenant's product.

A tenant that has left us is **churned**.

## Sites and hardware

**Site** is one physical gym. A tenant has one or more. A site carries its own
timezone, which is the timezone used for every calendar decision about events at
that site, and its own access hardware vendor.

**Access provider** is the door-controller vendor for a site, either
`access-provider-a` or `access-provider-b`. They are named generically because
the difference that matters is technical, not commercial: provider A reports
check-in timestamps as ISO-8601 with an offset, provider B reports a bare local
wall-clock string with no timezone information at all.

**Controller** is the box on the wall by the door. It holds an offline
**allow-list** so the door keeps working when the network does not. The nightly
access sync job pushes that list.

## Plans and subscriptions

**Plan** is a priced product a tenant sells. Name, price, interval, binding
months, site scope. Plans belong to a tenant and are never shared between them,
so "the Bas plan" is ambiguous without saying whose.

**Site scope** (column `sites_scope`) is either `home_site` (this plan only opens
the member's own gym) or `all_sites` (any of the tenant's gyms). This is the
single most common upsell.

**Subscription** is a member on a plan. The `status` column holds the **stored
status**, what someone asked for: `pending`, `active`, `cancelling`, `cancelled`.
Say stored status, never *intent*: an intent is a task typed in the intent box.
The type is `StoredStatus`. Whether a subscription is **frozen** is a fact about the `freezes` table, and whether it has
**ended** is a fact about `ends_on` and today's date. Both are computed, never
stored. `effectiveStatus()` in `src/domain/subscriptions.ts` is the function that
combines them, and it is what the UI shows. A stored `cancelling` records that
notice was given, and stays after the subscription ends. The effective status is
*Notice given* up to and including `ends_on`, and ended from the day after.

**Binding period** (`binding_until`) is the date until which the member committed
to stay. It blocks a **downgrade** and never blocks an **upgrade**. A freeze
pushes it out by the length of the freeze, because a frozen month is not a month
of membership. Removing a freeze gives back the days that will no longer be
frozen; the day of removal still counts as frozen. A freeze that has started is
cut short, not deleted: the days already frozen stay unbilled and stay on the
binding period. If notice has been given, `ends_on` is worked out again from the
shorter binding period. A plan change that starts a
new binding period counts it from that day and pushes it out by the frozen days
still ahead, so removing the freeze afterwards gives back only those.

**Notice period** is the number of days between a member giving notice and their
subscription ending. A tenant setting, 30 days by default, 60 at some operators.

**Cancellation** has three dates and they are all different:

| Date | Means |
|---|---|
| `cancelled_on` | The day the member gave notice |
| `notice_ends_on` | `cancelled_on` plus the notice period |
| `ends_on` | The last day of membership: the later of `notice_ends_on` and `binding_until`, rounded up to the end of the billing period if the tenant bills that way |

Access is granted up to and including `ends_on`. There is no grace after that.

**Freeze** (*uppehåll* in Swedish, *frys* in Norwegian, *tauko* in Finnish) is a
paused subscription for a whole number of months. Not billed, no access, binding
extended. Stored as an inclusive `starts_on` to `ends_on` pair; the member is
back on `ends_on` plus one day.

Say *freeze*, never "pause the account".

The month-end rule is the part that gets broken. A freeze covers whole months, so
one that starts on the last day of a month has to resume on the first day of a
month:

| Freeze starts | One month later, ends | Resumes |
|---|---|---|
| 15 March | 14 April | 15 April |
| 31 January | 28 February | 1 March |
| 31 January (leap year) | 29 February | 1 March |
| 31 March | 30 April | 1 May |
| 30 April | 31 May | 1 June |

Front desk books a lot of freezes "from the end of the month", so this path is
busy, and it is busiest in January and over the summer.

## Money and billing

**Billing period** is a calendar month, named `YYYY-MM`.

**Payment run** is the monthly batch that charges every member of one tenant. It
goes out on the **25th** and bills the calendar month it is in, in arrears. The
25th is not arbitrary: most Swedish and Norwegian salaries land on the 25th, and
a direct debit attempted the day before payday fails.

**Charge** is one attempt to take money for one member for one period. A retry is
a **new row** with a higher `attempt`, not an update, so the history of a
struggling account is readable.

Charge statuses:

| Status | Means |
|---|---|
| `pending` | Created, not yet sent |
| `succeeded` | Taken. `settled_at` is when the money actually arrives, two banking days later |
| `failed` | This attempt failed and another one is scheduled |
| `retrying` | Failed, and the next attempt is still in the future. This is live work |
| `abandoned` | Dunning gave up. Nobody is going to try again |

**Mandate** is the member's standing authorisation to be debited: Autogiro in
Sweden, AvtaleGiro in Norway. No mandate, no charge, and a cancelled mandate
fails identically forever, which is why it is a terminal failure.

**Failure code** is what the provider told us:

| Code | Retryable | Typical cause |
|---|---|---|
| `insufficient_funds` | Yes | Money arrives on payday |
| `technical` | Yes | Provider had a bad minute |
| `rejected_by_bank` | Yes | Usually transient at the receiving bank |
| `mandate_cancelled` | No | The member revoked the authorisation |
| `account_closed` | No | The account is gone |

**Dunning** is the retry sequence after a failed charge: by default three
attempts, three days apart. Every attempt costs a fee and sends a notification
the member reads as spam, so the cap and the interval both matter commercially.

**Abandoned** is the end of dunning, and it is the most important event in the
company's data. Two to three weeks after a member is abandoned, they cancel. That
lag is why a payment reliability problem shows up in the churn report a month
after it started, and why the churn report and the failed-payments report have to
be read together. Say *abandoned*, never "given up on".

A **cancellation** is voluntary: the member gave notice. A member lost after
dunning abandoned is **involuntary churn**, even though a cancellation follows
it. Keep the two apart: involuntary churn is a payment reliability problem, and
a cancellation is not.

**Proration** is splitting a period's price by days. A member who upgrades on the
12th of a 31-day month is charged 11 days of the old plan and 20 days of the new
one. The day of the change belongs to the new plan.

**Receipt** is the document a member can download for a successful charge. Its
currency is the tenant's currency, always, regardless of who is reading it.

## Classes

**Class** is one scheduled occurrence at a site: name, instructor, start, end,
capacity. Not a template; the weekly timetable produces class rows. Say class;
*session* in code means the signed-in user's session.

**Cancelled class** is a class the tenant has called off. It stays on the
timetable, and its bookings no longer give a place in a class that runs. Not to
be confused with a booking's `cancelled` status, which is one member's place
ending: the member cancelled it, or promotion released it.

**Booking** is a member on a class. Statuses: `booked`, `waitlisted`,
`cancelled`, `attended`, `no_show`. A member has at most one booking per class.

**Waitlist** is the ordered queue on a full class. `position` is 1-based and 1 is
next. Positions are closed up when somebody leaves the queue, so there are never
gaps.

**Promotion** is moving a waitlisted member into a freed spot. It is not just a
status change: a member waiting for the 18:00 spin class has usually booked the
18:15 circuit class as a fallback, and promoting them has to release that
fallback booking. Otherwise the site manager sees a class that looks full while
half the room does not turn up, which is the complaint they actually raise.

**Calendar file** is a member's download of their upcoming booked classes, for
their own calendar app. It is a snapshot at download, not a feed: nothing changes
in the member's calendar until they download again. Upcoming means booked and
not yet started. Each booking keeps one identity across downloads. A booking on a
class that has not started appears as cancelled when the member cancelled it,
when promotion released it, or when it is on a cancelled class, so a re-import
removes it rather than leaving the old class behind. A member gets a file as
long as it holds at least one entry, even if every entry is cancelled; only a
member with nothing to send gets no file.

**Fill rate** is bookings divided by capacity. **No-show rate** is no-shows
divided by attended bookings plus no-shows. Both are per site and per period, and
both are what an owner uses to decide whether to keep a timetable slot.

**Unmarked booking** is a booking on a class that has started whose attendance
was never recorded, so it is neither attended nor a no-show. Staff mark the
roster one booking at a time, so a class can hold both marked and unmarked
bookings. An unmarked booking counts in neither side of the no-show rate and is
reported on its own, because an entry nobody marked says nothing about the
member.

## Access

**Access event** is a swipe at a door: instant, site-local day, granted or
denied, and a reason. The site-local day is decided by the hardware adapter, so a
timezone bug in an adapter is a reporting bug.

Reasons a swipe is denied:

| Reason | Means |
|---|---|
| `frozen` | Mid-freeze, outside the grace window |
| `subscription_ended` | Past `ends_on`. No grace, ever |
| `not_started` | Before the subscription starts |
| `no_subscription` | No subscription at all |
| `unknown_card` | Card is not on the system |
| `member_blocked` | Blocked by the operator, usually an unpaid balance |
| `site_not_included` | A `home_site` plan at a different gym |

**Grace hours** (`access_grace_hours`, 48 by default) is how long access is still
granted **after a freeze starts**. It exists because a member who freezes at the
front desk at 17:00 is standing there in gym clothes, and locking them out of
that evening's session is the kind of thing that produces a one-star review.

It does not apply to cancellations. A cancelled subscription already ran to the
end of a generous notice period; after `ends_on` the card is dead. An ex-member in
the building at 22:00 is a security incident, and owners are unforgiving about it.

**Access sync** is the nightly job that pushes each site's allow-list to its
controller. **Sync lag** is how long since a site last synced successfully. A
site that has not synced is running on a stale list, which is both a security and
a support problem, so lag is an input to the tenant health score.

## Intent box

**Intent** is one task staff can ask for by typing it on the tenant surface:
freeze a subscription, find a member, change a setting. An intent has a name, a
description saying when it applies, an area, a kind, its fields and the **view**
where staff do it today. An intent never does more than staff can already do on a
page, under the same rules and permissions. Say intent for the task, never command
or action.

**Intent catalogue** is everything the **decision model** chooses among: the
intents, the **signposts** and *Something else*. Each entry has a name and a
description, and that is all the decision model sees when it chooses; an intent's
fields are asked only once its intent card is shown. Say description, never prompt
or when-sentence.

**Signpost** is a task staff do on the tenant surface that the intent box knows of
but builds no intent card for, such as giving notice or booking a class. It has a
name, a description and its view. When a signpost wins, no intent card opens;
staff get a **view link** to where the task is done. Say signpost, never decoy.

**Something else** is the catalogue's catch-all entry for an on-topic text that
fits neither an intent nor a signpost. When it wins, no intent card opens. Say
Something else, never none of the above or fallback intent.

**View** is one page of the tenant surface, with a name, a description, its area
and the permission it needs. The **view map** is every view. When no intent card
opens for an on-topic text, the intent box may offer one **view link**, "Open
Members", to a view the staff user may open.

**Intent kind** is *do* (a form that changes something), *know* (an answer;
nothing changes) or *change* (a tenant setting, old value and new).

**Area** is one of the seven sections of the tenant nav: Overview, Members,
Classes, Payments, Access, Reports, Settings. Every intent belongs to exactly one,
and its intent card carries the area's name as its title. Say area, never
category or module.

**Intent box** is the box in the tenant header where staff type. It sits beside
the nav and replaces nothing. Say intent box, never search box or command palette.

**Intent card** is what the intent box builds for one intent: the working
interface for the task, which staff finish in the card. At most three are shown,
the most probable first. Always write intent card in full: a bare *card* is the
member's access card.

**Completion** is the greyed rest of the most probable intent, shown in the intent
box after what staff typed; Tab accepts it. Say completion, never
auto-intent-complete or autocomplete.

**Intent engine** is what turns typed text into ranked intents and field values.
It asks a **decision model**, which picks among fixed alternatives and gives each
a probability, and a **generative model**, which reads typed details such as a
name or an email out of the text. Members, classes, plans and sites are never
invented by either: they are looked up in the tenant's own data and offered as
candidates. Say intent engine, never the AI or the OpenAI model.

**On-topic check** is the intent engine's separate yes or no on whether the typed
text asks for anything on the tenant surface at all. Ranking alone always yields
a first intent, even for nonsense, so no intent card is shown without a yes. Never
call it scope: tenant scope and site scope own that word.

**Field state** is how sure an intent card is of one field:

| State | Means |
|---|---|
| skeleton | Not known yet, or the text does not mention the field |
| candidates | Two or three values compete; staff choose one |
| suggested | One likely value, waiting for staff to accept it |
| filled | Settled |

A value staff set by hand is **pinned**: filled, and no later answer from the
intent engine changes it. Confirm needs every required field filled; it never
accepts a suggestion on staff's behalf.

**Consequence** is the sentence a do or change intent card shows before confirm,
saying what will happen in this glossary's words: "Anna Lind's subscription is
frozen from 1 December to 31 January." Say consequence, never preview or summary.

What staff type is free: any of the five languages, any word, *membership* and
*avsluta* included. What an intent card shows follows the staff screens column of
Words on screen, and the intent names follow the same rule: *Freeze a
subscription*, *Give notice on a subscription*, never membership, operator, cancel
or door event.

What staff type leaves for two vendors, the intent box's **sub-processors**:
TypeSafe (United States, the decision model) and Grunden (Sweden, the generative
model). The **opt-in** is the owner turning the intent box on in Settings by
accepting both; the acceptance is the event `intent_box.accepted`. Key accounts
are not offered the switch. The **first-use notice** tells a staff user, once,
where their text goes; until they acknowledge it nothing they type is sent. Say
acknowledge for the staff user and accept for the owner, never consent for either.

### Measuring the intent engine

**Phrase** is one text staff might type, with what the **intent engine** should
make of it: the expected intent or no intent card, and the typed details it should
read, or the signpost or view it should point to, or nothing. Its **phrase kind** is
one of:

| Phrase kind | Means |
|---|---|
| full | A whole ask for one intent, as staff usually type it |
| unusual | A whole ask with typos, abbreviations, two languages or two asks in one |
| half-typed | The start of an ask, as it looks mid-typing |
| not allowed | An ask for an intent the staff user typing it is not permitted to do; no intent card |
| no intent | An ask for a task with no intent card: a **signpost**, or *Something else*; no intent card |
| view | An ask to go to a page, such as "show payments"; a **view link**, no intent card |
| off-topic | About anything but the tenant surface; no intent card |
| nonsense | Not words; no intent card |

**Phrase set** is every phrase for every language, kept in the repo. It is the
lasting record; any copy in a tool is a copy. Say phrase set, never dataset, test
set or eval suite.

**Measurement** is three runs of the whole phrase set against the pinned models,
with the result for each phrase and each language. It is repeated whenever a
pinned version, an intent, the catalogue or a cut-off changes: how sure the
**decision model** must be before an **intent card** opens, or before a typed
detail is filled rather than suggested. Say measurement, never eval or benchmark.

**Must-pass phrase** is a phrase that has to come out right in all three runs of
a measurement, or the change waits. Every not allowed, no intent, view, off-topic
and nonsense phrase is one, and passes by opening no intent card. A phrase taken
from a costly mistake in real use is one too, and passes on its own expected
answer: the right intent card and fields, signpost, view link or nothing.

**Unstable phrase** is a phrase that came out right in some runs of a
measurement and wrong in others.

**Outcome** is what staff did with an intent card: *confirmed* untouched,
*corrected* (confirmed after changing a field by hand), *dismissed*, or
*reported* (staff pressed Wrong? on it).

**Missed ask** is an on-topic ask that opened no intent card and no view link,
after which the same staff user opened a tenant page by hand within 10 seconds.
It is the one sign in real use of an intent card that should have opened.
It is marked on the ask's trace as the score *missed*, valued with the id of
the view opened; no event is recorded and no path leaves the browser.

**Candidate version** is a model version measured beside the pinned one, to see
whether switching would be better, faster or cheaper. The intent box never uses
a candidate version; switching is a pull request that pins it.

**Held-out phrases** are the part of the phrase set, about a third of each
language and phrase kind, that no description or cut-off is tuned on. Their score
is read only to accept a change.

## Signals

**Event** is a row in `events`: who did what, per tenant. This is the
product-usage stream, and it is exported for the commercial side, so action names
are a public contract. Add a new action rather than repurposing an old one.

**Error** is a row in `errors`: something went wrong, with a module and usually a
tenant attached, so support can answer "is it just us" without a log search.

**Outbox** is every notification we would have sent. In development and CI
nothing leaves the machine; the fake email and SMS gateways write here, and the
notification log in the app reads it back.

**Health score** is 0 to 100 per tenant, computed from platform inputs only:
failed payment rate, 90-day churn, class fill, error rate, access sync lag and
member app adoption. Its job is to sort 340 tenants so a CSM knows who to call,
not to be a model. Support ticket volume and NPS live in other systems and are
joined in downstream, so they must never be folded into this number.

## Words on screen

Code, tickets and staff screens use the terms above. The member app speaks the
member's language, so a few words change there and nowhere else:

| Term | Member app | Staff screens |
|---|---|---|
| Subscription | membership | subscription |
| Site | gym | site |
| Access event | visit | check-in when granted, denied when refused |
| View link | n/a | *Open* plus the view's name as the nav shows it: *Open Payments*, *Open Classes* |
| Reported (an outcome) | n/a | *Wrong?* on the text button at the foot of an intent card or view link; *Thanks, we'll look at it.* under the intent box after it |

An access event is never called an *event* on screen: an Event is a row in
`events`.
