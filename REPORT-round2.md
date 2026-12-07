# SDU Smart Enrollment: round 2 report

This round builds on the version delivered in round 1 (its report is kept as `REPORT-round1.md`). The stack is
unchanged (Node.js, Express, SQLite through `better-sqlite3`, plain HTML/CSS/JS). Nothing was rebuilt from
scratch. The database is upgraded by the new migration `006_official_thresholds_and_deadlines`, which runs
automatically on the next start and writes a backup to `backend/data/backups/` first.
`backend/data/university.db` is never deleted or reset.

## 1. Files modified

| File | Change |
|---|---|
| `backend/lib/official-sdu.js` (new) | Official SDU data read on 2026-10-15: program pages, published thresholds, combinations, exams, 2027 milestones |
| `backend/lib/migrations.js` | Migration 006 (see section 3) |
| `backend/lib/eligibility.js` | Rewritten for categories A–E; published minimums kept apart from historical scores |
| `backend/lib/workflow.js` | Threshold history per program, deadline status/ordering/timeline, UNT-entry deadline logic removed |
| `backend/lib/validators.js` | `maskIin()` |
| `backend/routes/applications.js` | Strict UNT score 0–140, test year 2027 only, certificate exactly 9 digits, `GET /api/eligibility/check` |
| `backend/routes/admin.js` | Threshold fields, data status and source on rules, threshold history endpoint, deadline status / start date / group / source, year filter |
| `backend/routes/profile.js` | `iin_masked`, `verification` |
| `backend/seed.js` | No UNT-entry deadline and no invented dates for official milestones |
| `backend/tests/*.test.js` | 3 new tests, 4 updated (36 in total) |
| `frontend/index.html` | About SDU section replaces the blue seven-step panel |
| `frontend/account.html` | Profile only, no sidebar, no Preferences tab |
| `frontend/preferences.html` (new) | Preferences page, reached from the account menu |
| `frontend/dashboard.html`, `officer.html`, `admin.html` | Log out removed from the sidebar |
| `frontend/js/dashboard.js` | UNT form, program cards, Eligibility page with calculator, Deadlines page |
| `frontend/js/usermenu.js` | Masked IIN; Preferences links to the new page |
| `frontend/js/admin.js` | Threshold and deadline forms; the editable "Maximum UNT score" setting removed |
| `frontend/js/officer.js` | Shows the new assessment details |
| `frontend/css/main.css` | Landing, account pages, deadline and category styles |
| `README.md` | Features, API and data sections updated |

## 2. Features

1. **Landing page.** "About SDU University" with an introduction, location (Abylai Khan St. 1/1, Kaskelen),
   website, contact, the four faculties with live program counts, bachelor's programs, what the platform does,
   links to the official site and admissions page, a grant notice, and **Start application** / **Apply now**
   buttons that open the registration form. Login and registration stay on the same page; the step-by-step
   workflow stays in the dashboard.
2. **UNT score.** Digits-only input, placeholder "Enter your UNT score", helper "Enter a score from 0 to 140."
   Empty unless a score is saved. Values above 140, negative values, decimals, exponents and letters are
   rejected on the page and by the server with a field message. Nothing is clamped or truncated.
3. **Test year.** Read-only "2027". The server stores 2027 and rejects any other year. A saved record with
   another year is kept as it is and shows a warning asking the applicant to check and save again.
4. **Certificate number.** Exactly 9 digits on the page and the server, stored as TEXT (`061002553` stays
   `061002553`). No number is generated and nothing is marked verified automatically.
5. **Thresholds and eligibility.** Per program and admission year: grant threshold, paid threshold, subject
   combination, entrance exam, source link, verified date and status (verified / needs verification / not
   published / outdated), all editable by an administrator. Published values whose year is unknown live in a
   separate history table. Categories:
   * **A** meets the published grant threshold (paid threshold not published)
   * **B** meets the paid threshold, below the grant threshold
   * **C** meets both
   * **D** below the thresholds, or the subject combination is not accepted
   * **E** cannot be determined: thresholds not verified for the year, or an entrance exam still to be checked

   The Eligibility page shows requirement checks, missing requirements, combination mismatches, exams, an
   orientation-only comparison with the latest published values, and a calculator that updates when the score
   or program changes. Every result says that grants are awarded competitively. Historical competitive scores
   and actual awards (the officer's final decision) are separate fields.
6. **Deadlines.** The document upload deadline stays. The UNT-entry deadline is gone from the applicant view,
   the seed and the logic (the old row is kept inactive). Each deadline has title, description, applicant group,
   optional start date, due date only when known, status Confirmed / To be announced / Unverified, source link
   and verified flag. Admins edit everything and filter by admission year. A confirmed deadline needs a date and
   a source; a "To be announced" deadline cannot have a date. The applicant list is in date order with
   Upcoming / Overdue / Completed / To be announced filters.
7. **Navigation.** The sidebar has only the primary items. The account menu shows name, email, masked IIN
   (`••••••••1953`) and My application, Profile, Notifications, Deadlines, Application summary, Preferences,
   Help & FAQ, Log out. Log out is no longer in any sidebar; it still revokes the token and redirects.
8. **Profile.** Name, email, phone, masked IIN, creation date and verification status (from the identity
   document review), with editing and password change. No second sidebar and no Preferences tab.

## 3. Database changes (migration 006, additive)

* `programs`: `official_name_ru`, `official_url`, `entrance_exam`.
* `program_admission_rules`: `grant_min_score`, `data_status`, `source_url`, `verified_at`, `entrance_exam`,
  `combination_note`. Untouched round-1 placeholder minimums (50/75) are removed from the 2027 rule; rules an
  administrator edited are kept.
* New table `program_threshold_history` (published value, year if stated, source URL and quote, retrieval date).
* Program codes corrected in place: `6B0150` → `6B01503`, `6B01506` → `6B01502`, `6B01802` → `6B01801`.
  Applications keep their program.
* Program subject combinations replaced with the officially listed ones.
* `deadlines`: rebuilt once so `due_date` can be empty (every row and id copied; a test checks this), plus
  `start_date`, `status`, `source_url`, `applicant_group`, `previous_due_date`, `sort_order`. Demo dates for
  official milestones become "To be announced", with the old value kept in `previous_due_date`. Six official
  2027 milestones are added as "To be announced".
* Two FAQ answers are updated if they were never edited.

## 4. Tests and actual results

* `cd backend && npm test`: **36 passed, 0 failed.** New tests cover: UNT 0 and 140 accepted, and 141, 123123,
  −1, 12.5, 1e2 and letters rejected; test years 2026, 2015 and 2028 rejected and 2027 stored; 9-digit
  certificates with leading zeros; corrected codes and per-program history (not one value everywhere);
  categories A, B, C, D (low score and combination mismatch) and E (unverified, outdated, special exam);
  deadlines without a UNT-entry item, TBA without dates, date order and year filter; masked IIN and
  verification status. The migration test also checks that every legacy deadline keeps its id and date.
* Browser run in Chromium: **57 checks passed, 0 failed.** Covered: landing page and Start application; the UNT
  form (empty start, placeholder, helper, read-only 2027, five invalid scores, certificate with a letter);
  Eligibility E with the grant notice and calculator (result changes with the program, 150 rejected); score and
  certificate after reload; Deadlines (no UNT entry, document deadline present, TBA, nothing shown as
  confirmed); sidebar and dropdown items and masked IIN; Profile without sidebar or Preferences; Preferences
  saved across reload; logout from the dropdown on four pages; the officer and admin flows; an admin verifying a
  threshold; no horizontal scroll at 390 px on seven pages. The only console errors were the two intentional
  400 responses (spoofed upload, invalid setting).
* Restart: after stopping and starting the server on the same database, the applicant still had score 118,
  certificate `061002553` (type text), year 2027, program 6B06101, status Accepted and the deadlines.
* Upgrade of a round-1 database (built with the round-1 zip and its seed, with an applicant on old Physics
  `6B0150`, certificate `UNT-2026/123`, year 2026): migration 006 applied after a backup; the applicant now has
  `6B01503`, the old UNT values are unchanged, the UNT-entry deadline is inactive and the other demo rows are
  converted as described. The v1 legacy fixture still upgrades and works in the browser.

## 5. Official SDU pages used (read 2026-10-15)

* https://sdu.edu.kz/ru/admission/ (programs by subject combination, exams, documents, English level)
* https://sdu.edu.kz/ru/ and https://sdu.edu.kz/ru/o-nas/ (introduction, 1996, English teaching, address)
* 34 program pages; each URL is stored in `programs.official_url` and in `backend/lib/official-sdu.js`

## 6. Thresholds found

All values are the "Пороговый балл" printed on each program page. **No page states the admission year**, so none
is stored as a confirmed 2027 rule. They are in `program_threshold_history`, and every 2027 rule is "needs
verification". I re-read 6B01702 (133/80) and 6B04105 (90/50) to confirm the collected values.

| Code | Program | Grant | Paid |
|---|---|---|---|
| 6B06101 | Information Systems | 120 | 50 |
| 6B06102 | Computer Science | 120 | 50 |
| 6B06103 | Mathematical & Computer Modelling | 120 | 50 |
| 6B06104 | Multimedia Science | 120 | 50 |
| 6B01504 | Informatics (Pedagogy) | 110 | 75 |
| 6B06105 | Software Engineering | 120 | 85 |
| 6B06107 | Business Information Systems | 120 | 85 |
| 6B05401 | Mathematics (Scientific) | 120 | 50 |
| 6B05402 | Statistics and Data Science | 120 | 50 |
| 6B01502 | Chemistry | 115 | 75 |
| 6B01505 | Biology | 115 | 75 |
| 6B01101 | Pedagogy and Psychology | 85 | 75 |
| 6B01301 | Pedagogy & Methods of Primary Education | 80 | 75 |
| 6B01801 | Social Pedagogy | 120 | 75 |
| 6B03103 | Applied Psychology | not on page | 50 |
| 6B01701 | Kazakh Language & Literature | 130 | 75 |
| 6B02304 | Applied Philology | 120 | 60 |
| 6B04201 | Applied Law | 100 | 75 |
| 6B04202 | International Law | 100 | 75 |
| 6B04203 | Law of Public Administration | 100 | 75 |
| 6B04104 | Finance | 100 | 60 |
| 6B04103 | Accounting & Audit | 100 | 60 |
| 6B04101 | Economics | 100 | 60 |
| 6B04105 | Digital Marketing | 90 | 50 |
| 6B04102 | Management | 100 | 60 |
| 6B01702 | Two Foreign Languages | 133 | 80 |
| 6B01703 | Two Foreign Languages (Double Degree) | not on page | 80 |
| 6B02302 | Translation Studies | 125 | 65 |
| 6B03101 | International Relations | 100 | 60 |
| 6B01707 | Russian Language and Literature | 85 | 75 |
| 6B01601 | History | 120 | 75 |
| 6B03205 | Multimedia and AI Journalism | 100 | 80 |
| 6B01503 | Physics | page could not be read | |
| 6B01501 | Mathematics (Pedagogy) | page could not be read | |

## 7. Values and dates still unavailable

* Confirmed 2027 grant and paid thresholds for every program (the pages show no year).
* The threshold PDFs linked from the admissions page are on Google Drive and could not be opened from here.
* The pages for 6B01503 Physics and 6B01501 Mathematics (Pedagogy) failed to load, so no values are stored.
* 2027 dates for application submission, the special pedagogical exam, the creative exam, final documents,
  tuition contract and payment, and dormitory applications: none published. The vacant-grant date on the
  admissions page is from 2024 and was not used. The academic calendar for continuing students was not used.

## 8. Limitations and assumptions

* Category D also covers "subject combination not accepted", because the five categories have no separate slot
  for it; the reason is shown.
* The special exam is attached to all 6B01 (education) programs. This is inferred from the code group, because
  the admissions page lists the exam without naming programs.
* Combinations come from the group headings on the admissions page; only three program pages list their profile
  subjects. Journalism (creative exam) has no UNT combination and can be chosen with any combination.
* The four faculties are the ones you specified; SDU's own navigation uses different school names.
* "Verification status" on the profile means the admissions office approved the identity document. There is no
  email or phone verification in the platform.
* The old "Maximum UNT score" setting is no longer editable; 140 is fixed in code.
* In old databases a dated legacy deadline can share a title with a new TBA milestone (for example a legacy
  "Dormitory application deadline" now marked Unverified). Nothing was deleted; an administrator can deactivate
  one of them.

## 9. Workbook v10 discrepancies (not implemented)

* The `main` sheet still has a "3.0 Confirm University" row and three duplicate Deadline Tracker rows.
* The "User Story 3" and "US3QATest" sheets still describe Confirm University ("My University", grant-linked
  universities). User Story 4 says "within my confirmed university" and User Story 6 says "based on the
  applicant's university and program". The flow was not reintroduced.
* QA test sheet numbers in `main` are shifted relative to the sheet names (for example story 9 → US8QATest).
* Stories 1 and 11 mention a "grant database" and "grant confirmed"; grants are never confirmed automatically.
