# Book a class

Members book classes from the timetable in the member app and can cancel them.
When a class is full they join the waitlist, and the promotion job moves them
in when a place frees up.

## Sub-features

- `book-room` books a class that has room.
- `book-cancel` cancels a booking the member made.
- `book-waitlist` joins the waitlist of a full class, and shows the position.
- `book-promote` moves a waitlisted member into the class after a cancellation
  (job `npm run jobs:waitlist-promote`).
- `book-calendar` serves the member's booked classes as a calendar file
  (`/me/calendar`).

## How to get to it (user POV)

- Open `/me` as a member and use the timetable's `Book`, `Join waitlist` or
  `Cancel` button.
- For the roster as staff, go to Classes on `/app`.

## Driving it with Playwright

Preconditions:

- Doctor exits 0 and a run is open.
- `memberLogin('Träningsverket Lund')` gives a member user. Then
  `classFor(memberId, 'room')` gives a class with room, and
  `classFor(memberId, 'full')` gives a full one.

Steps:

- **Become the member.** Run `signIn(context, login.userId)`, then
  `page.goto('/me')`. A heading matches `/^Hej /`.
- **Book.** Find the row with `page.locator('tr[data-class-id="<classId>"]')`
  and choose `Book` in it. The row shows `Booked`, and `bookings` has
  `status = 'booked'` and `position = null`.
- **Cancel.** In the same row, choose `Cancel`. The row offers `Book` or
  `Join waitlist` again. The booking reads `cancelled` and a
  `booking.cancelled` event exists.
- **Waitlist.** On a full class's row, choose `Join waitlist`. The row shows
  the position, and `bookings.position` is set.
- **Proof.** Take a screenshot of the row after each step, and attach the
  `bookings` row and the event.

## Gotchas

- Class names repeat across the timetable. Always target the row by
  `data-class-id`.
- The timetable follows the seeded day, not the real clock.
- Promotion happens in a job, not in the UI. Run
  `npm run jobs:waitlist-promote -- --now <day> --tenant <id> --dry-run` first,
  then without `--dry-run` while the run is open, and report that the job was
  the path.
- In a full run, the calendar-file e2e scenarios AS-4 and AS-10 are known to be
  flaky. Drive `book-calendar` on its own.
