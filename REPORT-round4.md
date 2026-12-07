# SDU Smart Enrollment: round 4 report

Round 4 builds on round 3 (its report is kept as `REPORT-round3.md`). Nothing was rebuilt. The only database
change is the new migration `008_deadline_dates_and_marks`. It backs the database up first, deletes nothing and
adds the `deadline_marks` table. `backend/data/university.db` is never deleted or reset.

## 1. Requests and changes

| Request | Change |
|---|---|
| Remove "Thresholds pending" from Choose program | The badge is gone. A card shows "Thresholds verified" only when the thresholds are verified for the year |
| Exact dates in ascending order on every deadline | See the calendar below |
| Remove "Planning estimates for the 2027 admission cycle…" | Removed together with its container and CSS |
| An interactive feature on the Deadlines tab | A personal admission plan (section 2) |

The calendar, in ascending order:

| Deadline | Dates |
|---|---|
| Application submission and document upload | 20 Jun – 20 Jul 2027 |
| Additional entrance examinations | 24 – 28 Jul 2027 |
| Review of applications | 21 Jul – 10 Aug 2027 |
| Dormitory applications | 1 – 15 Aug 2027 |
| Paid-study contract and payment | 11 – 20 Aug 2027 |
| Dormitory move-in (new) | 25 Aug 2027 |

These are **demo dates, not official SDU dates**. They are stored with the status "Unverified" and an
administrator edits them in Admin → Deadlines. Applicants don't see a status badge; only a confirmed official
date gets a "Confirmed" badge.

## 2. The Deadlines tab as a personal plan

* **Live countdown** (days, hours, minutes, seconds) to the next deadline that is still open.
* **Progress**: "N of 6 done" with a progress bar.
* **Timeline** from 20 June to 25 August with a pin for each deadline and month marks. The next deadline is
  highlighted, and a red "Today" mark appears while the cycle is running. Clicking a pin scrolls to its card and
  highlights it.
* **"Mark as done" checklist** on every card:
  * Marks are saved per applicant in the database (`PUT /api/me/deadlines/:id/done`), not in localStorage.
  * Steps the platform already knows are complete, such as a submitted application, are ticked automatically.
* **Calendar export**:
  * "Add all to my calendar" downloads an .ics file with every open deadline and a reminder 3 days before each.
  * Each card has its own .ics download and a Google Calendar link.

## 3. Files changed

* `backend/lib/official-sdu.js`: the demo dates.
* `backend/lib/migrations.js`: migration 008.
* `backend/lib/workflow.js`: done marks in `deadlinesFor` (`auto_done` and `marked_done`) and `markDeadline()`.
* `backend/routes/applications.js`: `PUT /api/me/deadlines/:id/done`.
  * Applicants only; staff get 403.
  * The body must be `done: true` or `false`, otherwise 400.
  * A deadline that doesn't exist or doesn't apply to the applicant gives 404.
* `backend/tests/workflow.test.js` and `clean-install.test.js`: updated for the dates and the checklist.
* `frontend/dashboard.html`, `frontend/js/dashboard.js` and `frontend/css/main.css`: the Deadlines page, the
  program card badge, and the removed note.
* `README.md`.

## 4. Tests actually run

* **Backend:** `cd backend && npm test`: 36 tests, all pass. The deadline test checks:
  * the six dates in order;
  * that no demo date is shown as official;
  * that marks are saved, are separate per applicant, and can be removed;
  * 400, 403 and 404 responses on the new route.
* **Browser** (Playwright, Chromium, desktop 1360×900 and mobile 390×844): 119 checks on a fresh database, all
  passed. They include everything from round 3, plus:
  * no "Thresholds pending" badge;
  * the deadline order and the exact date on each card;
  * the note is gone;
  * the countdown ticks;
  * six timeline pins;
  * ticking a deadline updates progress, still shows after a reload and is not in localStorage;
  * the .ics files are valid, with a reminder and one event per card;
  * the Google Calendar link;
  * clicking a pin highlights its card;
  * no horizontal scroll on mobile.
* **Console:** no page errors. The only two 400 responses come from the tests that deliberately send invalid
  input (the fake PDF upload and the 99 MB setting).
* **Upgrade from a round 3 database** (with an applicant, documents and history created by the round 3 browser
  run): only 008 was applied, with a backup written first.
  * users, applications, documents, UNT results, notifications, the audit log, history and rules are identical.
  * Deadlines went from 7 to 8 rows (the new move-in row).

## 5. Remaining issues

* The dates are demo data. Replace them in Admin → Deadlines once SDU publishes the real ones.
* The 2027 thresholds are still unverified, so programs show "Pending confirmation for 2027" in the thresholds
  row. Only the badge was removed.
* Browser checks ran in Chromium only, with touch emulated. They were not run in Safari, in Firefox or on a
  physical phone.
