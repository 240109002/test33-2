# SDU Smart Enrollment: round 3 report

Round 3 is a UI/UX refinement and content cleanup on top of the round 2 version (its report is kept as
`REPORT-round2.md`, round 1 as `REPORT-round1.md`). Nothing was rebuilt. The stack is unchanged (Node.js,
Express, SQLite through `better-sqlite3`, plain HTML/CSS/JS). The only database change is the new migration
`007_deadline_estimates`. It runs automatically on the next start and writes a backup to
`backend/data/backups/` first. It deletes no rows: retired deadlines are only deactivated.
`backend/data/university.db` is never deleted or reset.

## 1. Files changed

| File | Change |
|---|---|
| `frontend/js/sidebar.js` (new) | Icon set, collapsible groups, hover/keyboard expansion on desktop, backdrop/Escape/link-tap closing on phones |
| `frontend/css/main.css` | Sidebar rail rewritten in place (old duplicate brand/nav rules removed); landing trimmed; eligibility result card; deadline cards; old `.assessment-head` and landing blocks removed |
| `frontend/dashboard.html` | Grouped navigation (Main / Application / Services) with icons; Eligibility and Deadlines page headers; planning note slot |
| `frontend/officer.html`, `frontend/admin.html` | Same icon rail and `sidebar.js` (their links are unchanged) |
| `frontend/index.html` | "SDU University" with short description, two buttons and a compact contact footer; removed the admission-year line, the Official Website card, faculty cards, feature list and steps |
| `frontend/js/dashboard.js` | Program cards (Preliminary and Exam rows removed); Eligibility results card, historical reference and calculator; overview card; deadline cards |
| `frontend/js/admin.js` | Deadline form: "Estimated period" status and field; the list shows the period instead of "TBA" |
| `backend/lib/eligibility.js` | Applicant statuses and per-threshold results added; texts changed (see section 2); A–E logic unchanged |
| `backend/lib/official-sdu.js` | 2027 planning estimates and the list of retired milestones |
| `backend/lib/migrations.js` | Migration 007 (section 3) |
| `backend/lib/workflow.js` | Deadline status labels: Estimated, Awaiting confirmation |
| `backend/routes/admin.js` | Deadline status `estimated` with `estimated_period` (required, no exact date allowed); kind `review` |
| `backend/routes/applications.js` | Calculator returns the same summary as the applicant's own result; assistant answer uses the new note |
| `backend/seed.js` | No longer inserts the demo deadlines with invented days (20 and 25 July) |
| `backend/tests/workflow.test.js`, `clean-install.test.js` | Updated for the new texts, statuses, estimates and migration count |
| `README.md` | Features and data sections updated |

## 2. UI changes

**Sidebar (applicant, officer and admin pages).**
* On desktop the sidebar is a 64 px icon rail that is always visible. It widens to 248 px on hover (200 ms
  transition) and collapses 120 ms after the pointer leaves.
* The content column narrows with it instead of being covered. There is no horizontal scroll.
* Keyboard focus inside the rail (Tab) expands it, and Escape collapses it.
* Applicant hierarchy:
  * MAIN: Overview
  * APPLICATION: Documents, UNT results, Faculty & Program (a collapsible group holding Faculty and Program),
    Eligibility, Submit & track
  * SERVICES: Deadlines, Notifications, Dormitory, Help & FAQ
* Line icons replace the numbers. Section labels show only when expanded.
* The active item has a light blue background, SDU-blue text and a 3 px accent bar. A group that contains the
  active page opens by itself.
* Counters (documents, notifications) become a small dot in the collapsed rail.
* On phones (767 px and narrower) the menu button opens the panel over a dimmed backdrop. Tapping outside,
  pressing Escape or choosing a page closes it, and focus returns to the menu button.
* Each page has exactly one link and none is a dead link (checked in section 4).

**Landing page.** The heading is "SDU University". Below it are two short paragraphs taken from round 2's checked
facts, then the Start application and I already have an account buttons. Address, phone, email and the
admissions link sit in a compact footer. The following were removed: "Bachelor's admission 2027", the Official
Website card, the intro blocks, the faculty cards, the steps list and the public-info request that filled them.

**Program cards.**
* Removed: the "Preliminary" row and its category badge, and the long "Exam" row.
* An entrance exam now shows as a one-line disclosure, "Additional admission requirements: Special pedagogical
  exam" (or Creative exam). The full text appears only when it is opened. The exam data is unchanged in the
  database.
* Thresholds show only when verified for the year (for example "Grant 120 · Paid 50 (2027)"). Otherwise they
  read "Pending confirmation for 2027".
* Kept: code, name, faculty, profile subjects, study format and duration, and the official program page link.

**Eligibility page.**
* A compact "Your assessment" card shows:
  * the UNT score;
  * the program;
  * the grant and paid-study thresholds, only when verified for the year, each marked Meets or Below;
  * one sentence of explanation;
  * any additional admission requirement.
* The card has one of four statuses:
  * Meets published threshold
  * Below published threshold
  * Awaiting threshold verification
  * Additional review required
* How the internal categories map to the statuses:
  * A, B and C give "Meets published threshold". The per-threshold rows show which thresholds are met.
  * D from scores gives "Below published threshold".
  * D from a subject-combination mismatch gives "Additional review required", with the reason as the sentence.
  * E with unverified thresholds gives "Awaiting threshold verification".
  * E from an entrance exam gives "Additional review required".
* "E: Cannot be determined yet" is no longer shown to applicants.
* Earlier published values appear only in a separate "Historical reference" section, introduced by
  "Current-year thresholds are pending confirmation."
* The page has exactly one note: "Assessment is based on the published requirements currently available. Final
  admission and grant decisions are made by the university and the official grant competition."
* Removed: the grant-competition banner, the "Not yet verified" list (officer review of UNT and documents, the
  2027 thresholds line), "year not stated" and the old category E summary.
* The overview card and the calculator use the same statuses.

**Deadline tracker.**
* The note "Planning estimates for the 2027 admission cycle. Official dates will be updated when SDU publishes
  them." appears once at the top.
* Five compact cards, each with a calendar icon, the activity, the estimated period, who it applies to, one
  sentence and a small "Estimated" badge:
  * Application submission and document upload: July–August 2027
  * Additional entrance examinations, where applicable: August 2027
  * Review of applications and admission status updates: August–September 2027
  * Paid-study contract and payment arrangements: August–September 2027
  * Dormitory applications: August 2027, subject to official confirmation
* Removed:
  * "Final documents and enrollment confirmation"
  * the "Official source" links
  * the big "TBA" labels
  * day-level dates
* Filter chips appear only when there is more than one group to filter.
* The calendar export button shows only when a dated deadline exists.
* There is no UNT-entry deadline.

## 3. Database (migration 007)

* Adds the `deadlines.estimated_period` column.
* For admission year 2027 it updates a milestone from 006 only if it is untouched: still "to be announced",
  with no date and not verified. It then sets the new title, the period, the group, the sentence and the status
  `estimated`. It adds the new "Review of applications…" row if missing.
* It deactivates three kinds of rows:
  * "Final documents and enrollment confirmation";
  * the separate creative-exam row, now covered by "Additional entrance examinations";
  * the demo "Document upload deadline" (20 July) and "Program selection deadline" (25 July). These carried
    invented days; the document upload period is now on the first card.
* Rows an administrator changed are not touched.
* Administrators can still add exact dates in Admin → Deadlines. "Confirmed" still requires a date and a
  source link. "Estimated" requires a period and refuses an exact date.

## 4. Tests actually run

All of these were run in this round on the final code. Results:

* **Backend:** `cd backend && npm test`: 36 tests, 36 pass, 0 fail. The tests were updated for:
  * the status labels;
  * per-threshold results;
  * the removed texts, asserted to be absent;
  * the exact note text;
  * the five estimates with their periods;
  * retired rows inactive but still present;
  * validation of the estimated status;
  * the migration count of 7.
* **Browser, desktop 1360×900 and mobile 390×844 with touch:** a Playwright script (Chromium) ran on a fresh
  database: 109 checks, all passed. It covers:
  * Landing: the heading, the removed content, both buttons and the contact footer.
  * Registration and login, with the IIN and form errors.
  * Document upload: a valid PDF and PNG, and a fake PDF that is rejected.
  * UNT save: 0–140 validation and the 9-digit certificate, still shown after a reload.
  * Faculty and program selection, with no Preliminary or Exam rows.
  * The eligibility card: the status, the score and program, ten removed phrases asserted absent, the historical
    reference with 120, exactly one note, and the calculator (mismatch, and 150 rejected).
  * Submission.
  * Deadlines: the five cards and periods, five Estimated badges, no TBA, no Official source link, no day-level
    dates, and the note shown exactly once.
  * The sidebar:
    * 64 px when collapsed, with section labels hidden;
    * 248 px on hover, with the content beside it and no horizontal scroll;
    * collapses when the pointer leaves;
    * the group toggles and shows Faculty and Program;
    * each of the 11 applicant links opens its own page and is highlighted, with no duplicates;
    * Tab into the rail expands it.
  * The account dropdown, logout, profile and preferences.
  * The officer review flow, and admin thresholds and deadlines (the admin list shows the periods).
  * Mobile: the menu is closed by default; tapping the button opens it; tapping outside, pressing Escape or
    choosing a link closes it; and seven pages have no horizontal scroll.
* **Console:** no page errors. Two 400 responses are logged, both on purpose: the fake PDF upload and the invalid
  settings value (99 MB) in the validation tests.
* **Upgrade from a round 2 database:** I created a database with the round 2 code and ran the round 2 browser
  script against it. The round 3 server then started on that database and applied only `007_deadline_estimates`,
  with a backup written first.
  * users, applications, documents, UNT results, notifications, the audit log, status history, FAQ, programs and
    rules are byte-identical before and after.
  * Deadlines went from 8 to 9 rows, with none deleted.
  * The applicant logs in and sees the application, the five estimate cards and the new eligibility status.
  * `/api/me` without a token returns 401, and `/uploads/...` returns 404 (not public).
* **Upgrade from the round 1 fixture** (`tests/fixtures/legacy-v1-university.db`): migrations 001–007 applied.
  The legacy account checks passed: the KBTU notice, the old rejected photo, the name split and confirmation,
  the old UNT score and the officer list. The two 401 messages in that run happen because the script clears
  localStorage while a page is still loading; they are not an application error.

## 5. Remaining issues

* The 2027 thresholds are still not verified. Until an administrator enters them with a source link, every
  program shows "Awaiting threshold verification" (or "Additional review required" for exam programs).
* The deadline periods are the planning estimates given for this round. They are not official SDU dates and are
  labelled "Estimated". They need replacing with confirmed dates once SDU publishes them.
* The demo Document upload and Program selection rows are inactive now. If they were real platform deadlines,
  an administrator can reactivate them in Admin → Deadlines, but they would need month-level wording or a
  confirmed date.
* The Help & FAQ answer "Does a high UNT score guarantee a grant?" still explains that grants are competitive. It
  is not one of the exact texts removed from the eligibility page.
* Officer and admin screens still use the internal wording, for example "Preliminary assessment" in the officer
  view and "category E" in the admin help text.
* Browser checks ran in Chromium only, with touch emulated. They were not run in Safari, in Firefox or on a
  physical phone.
