# Schedule improvement plan

**Date:** 2026-12-10
**Area:** Schedule (`/schedule/`), with the shared event view used by Calendar

## 1. What the deep dive found

| # | Finding | Effect for the family |
|---|---------|-----------------------|
| 1 | A repeating event created exactly ten occurrences and then stopped. | "Every day" ran out after ten days, "every week" after ten weeks. Reminders stopped with them. |
| 2 | Changing the repeat rule of an older event only planned occurrences from its first date, all in the past. | Nothing new appeared, so the change looked lost. |
| 3 | Editing a series' time only moved the first ten occurrences. | Later occurrences kept the old time. |
| 4 | Any edit of an event with an old-style `repeat_rule` cleared that rule. | Editing a title quietly stopped the repeat. |
| 5 | There was no way to end a series. | The only option was deleting occurrences one at a time. |
| 6 | Nothing could be moved to another day without opening the editor and retyping the date. | Unfinished to-dos piled up on past days, out of sight. |
| 7 | Unfinished tasks from earlier days were invisible from today. | Forgotten tasks. |
| 8 | Adding an event always meant the full form. | Slow for "Dentist tomorrow 14:30". |
| 9 | Double bookings for the same person were never mentioned. | Clashes noticed too late. |
| 10 | Today's agenda did not show what is happening now or next. | More scanning on a phone. |

## 2. What changed

### Repeating events never run out
- `schedule/series.php` (new) keeps every series filled ahead on a rolling horizon: daily and weekday series 60 days,
  weekly 26 weeks, monthly 12 months, yearly 5 years.
- It runs when Schedule, Calendar or Timeline loads (for the days on show, up to a year ahead), and hourly from
  the reminders job (`core/TimedJobs.php`), so reminders continue while nobody opens the app.
- A series that ran out recently (within the same span) continues from today. This repairs series that stopped
  under the old ten-occurrence limit. Days it missed stay empty.
- A series ended with "this and later", or whose last occurrences were deleted, stays ended. Deleted
  occurrences are never created again.
- New column `events.recurrence_slot` remembers the day an occurrence was planned for once it is moved on its
  own, so a moved occurrence is never created a second time and still follows edits to the series.
- Editing a series' time, title or checklist updates every upcoming occurrence; ones moved on their own keep
  their new day and time. Changing the rule re-plans the upcoming occurrences from today.
- Deleting a repeating event asks: **Only this event** or **This and all later events** (ends the series;
  completed events stay as a record).

### Move to another day, with Undo
- New `move` API action: moves one or many events by whole days, keeping time and length.
- **Move to another day** in the event view (Schedule and Calendar): Today, Tomorrow, Next day, A week later,
  or any date. Every move shows an **Undo** button for ten seconds.
- **Move** in the bulk selection bar.
- Repeating events move only that once.

### Unfinished tasks are carried forward
- **Still to do from earlier** (today's day view): open to-dos from the past two weeks, most recent first,
  each with a tick box, one-tap **Today**, and **Move all to today**.
- **Move N unfinished to tomorrow** in Day progress (or "to today" on a past day) opens a list to tick which
  tasks move, then the day.
- To-do, work, study, focus and reminder events carry over, and any event with open checklist steps.
  Daily and weekday routines do not: tomorrow already has its own.

### Quick add
- One line under the hero: "Dentist tomorrow 14:30 @Sam", "Gym every weekday 6am for 45 min",
  "Party sat 8pm-1am #family !". A live line underneath shows exactly what will be saved.
- Reads days (today, tonight, tomorrow, weekday names, next week, in 3 days, 24 dec, 2027-01-15), times
  (14:30, 9am, 2-4pm, at 3, noon, for 30 min), `@name`, `#type`, `!` / `!!` priority and `every …` repeats.
  Without a time it is an all-day task. The parser is `schedule/js/quick-add.js`, with Node tests.
- After saving it stays on the day on show, with **Edit** or **Show** in the message.

### Smaller improvements
- **Now** chip and highlight on the event that is happening, and "Next: … in 25 min" under today's heading.
- **Overlaps …** chip on events that clash with the same person's other timed plans, and a note in the save
  message when a new or edited event clashes.
- Keyboard: `Q` quick add, `N` new event, `T` today, `←` / `→` previous and next day or week, `/` search.

## 3. File tree

```
migrations/schedule-series-v1.sql        new   recurrence_slot column
schedule/series.php                      new   rolling horizon, slot arithmetic
schedule/js/quick-add.js                 new   quick add parser (browser + Node)
schedule/api/write.php                   edit  series edits, move, delete following, overlaps
schedule/api/events.php                  edit  move action, delete scope, overlaps in save result
schedule/planner.php                     edit  carry-over, earlier tasks, day overlaps
schedule/index.php                       edit  extension on load, earlier tasks, quick add form, members
schedule/agenda.php                      edit  earlier list, carry button, now/overlap chips, bulk Move
schedule/js/schedule.js                  edit  mover, undo messages, carry-over, quick add, now/next, keys
schedule/css/schedule.css                edit  styles for the above (shared with Calendar)
schedule/timeline/index.php              edit  extension on load
calendar/index.php                       edit  extension on load
calendar/js/calendar.js                  edit  Undo in messages, overlap note
shared/components/event-view.php         edit  Move button, move dialog, repeating delete dialog
shared/js/event-view.js                  edit  createMover, move and repeating delete in the event view
core/TimedJobs.php                       edit  hourly series extension
maintenance/release-check.php            edit  applies and verifies the migration on deploy
.github/workflows/main.yml               edit  migration, new tests, deployed asset checks
tests/schedule-series.php                new   database test for series, move, delete following
tests/schedule-quick-add.test.cjs        new   quick add parser tests
```

## 4. SQL migration

`migrations/schedule-series-v1.sql` (safe to run more than once; the deploy applies it automatically
through `maintenance/release-check.php`):

```sql
ALTER TABLE events ADD COLUMN IF NOT EXISTS recurrence_slot DATETIME NULL DEFAULT NULL AFTER recurrence_parent_id;
```

## 5. Test checklist

Automated (run in CI):
- [x] `php tests/schedule-series.php` against a disposable database (slot arithmetic for every rule, rolling
  extension, resume after running out, move and undo, series edits, delete following, overlaps, other
  families refused).
- [x] `node --test tests/schedule-quick-add.test.cjs`.
- [x] `php -l` and `node --check` on every file.

By hand on the live site after deploy:
- [ ] A daily event created before the deploy shows occurrences beyond its old tenth day.
- [ ] Create "Test every day" with quick add (`Test every day 7am`); Calendar a month ahead still shows it.
- [ ] Open an event › Move to another day › Tomorrow; it moves, and Undo puts it back.
- [ ] Move one occurrence of a repeating event; the rest of the series stays put.
- [ ] Delete a repeating event › This and all later events; later days are empty and completed ones remain.
- [ ] Leave a to-do unticked yesterday; today shows it under "Still to do from earlier"; Today moves it.
- [ ] Day progress › Move N unfinished to tomorrow; untick one, choose Tomorrow; only the ticked ones move.
- [ ] Select events › tick two › Move › A week later.
- [ ] Two timed events for the same person at the same time show "Overlaps …"; saving one mentions it.
- [ ] During an event today it shows "Now"; the heading shows the next event.
- [ ] Keys Q, N, T, ← and → on a computer; nothing happens while typing in a field.
- [ ] On a phone (app WebView): quick add, move dialog and Undo fit the screen and the back button closes dialogs.
- [ ] Calendar: Move to another day and Undo work from its event view.

## 6. Next ideas

- Drag an event to another time or day on the Timeline and week view.
- "Snooze" a reminder notification straight into a move (Tomorrow / Next week) from the push message.
- An end date or "for N times" on repeating events, set in the editor.
- A morning summary push: today's events and unfinished tasks.
- Suggest a free slot when a new event overlaps.
- Per-person colour lanes in the week view.
