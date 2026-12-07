# SDU Smart Enrollment: upgrade report

Upgrade of the existing Smart University Enrollment System into **SDU Smart Enrollment** for Suleyman Demirel
University only. The stack is unchanged: Node + Express, SQLite with better-sqlite3, plain HTML/CSS/JS, JWT with
bcryptjs, multer. Setup instructions are in `README.md`.

## 1. Problems found in the original project

* **better-sqlite3 build for the wrong platform.** The archive shipped `node_modules` with a Windows (PE32+)
  `better_sqlite3.node`, so the server cannot start on macOS or Linux. Fix: reinstall on the target machine
  (README 1.3). `better-sqlite3` was raised to ^12.4.1, which has prebuilt binaries for Node 20–26, including
  Apple Silicon.
* **Hard-coded multi-university flow.** The code had a fixed KBTU / KazNU / ENU / AITU / MNU / SDU choice and
  an automatic `GRANT_THRESHOLD = 120` rule that set "grant confirmed" from the score alone.
* **Names.** Registration had a single `full_name` field. IIN validation checked only the length (no date and no
  check digit).
* **Forgotten password.** The page said "instructions sent", but no email is sent anywhere.
* **Documents.**
  * Uploads checked only the extension and the browser-reported MIME type.
  * Files under 1 KB were rejected automatically.
  * `/documents` crashed when a program had no `required_documents`.
* **No real workflow.**
  * There was no status state machine and no status history.
  * Officers could only set document statuses and the ENT score.
  * Admins could not edit or delete anything except FAQ entries.
* **Fake progress.** Progress was a frontend guess (`progress_percent || (program ? 40 : 10)`).
* **Dormitory.** Dormitory requests were approved instantly, with no capacity check.
* **`documents.html` and `help.html`** were only redirects.
* **Seed script.**
  * It deleted "duplicate" rows, which is destructive.
  * It created staff accounts with the weak passwords `officer123` / `admin123`.
* **Security gaps.**
  * Rate limiting covered only login and availability checks.
  * Tokens could not be revoked.
  * Role changes did not apply until the token expired.
* **Orphaned uploads.** The archive contained 9 uploaded `.jpg` files in `backend/data/uploads/` but no
  database, so nothing referenced them. They are not included in the new zip.

## 2. Features implemented

* **Registration and accounts**
  * Separate first, last and middle name.
  * Kazakhstan IIN validation (birth date, century digit, check digit), on the server and in the browser.
  * Normalised phone and email; IIN and email are unique.
  * Password confirmation.
  * Logout, password change and deactivation revoke tokens.
* **Applicant flow**
  * Registration → Documents → UNT results → Faculty → Program → Eligibility → Tracking.
  * Everything is stored in SQLite and survives refresh and restart.
  * Real progress, next-step tasks, deadlines with reminders, notifications with unread counts.
  * Printable application summary.
  * `.ics` export of deadlines.
* **Documents**
  * Configurable checklist, including items specific to one program.
  * PDF, JPG, JPEG and PNG only, with a size limit (default 10 MB) and magic-byte content check.
  * Random file names, private storage and authenticated download for the owner and staff only.
  * Version history.
  * Rejected or returned files can be re-uploaded, also while the application is under review.
  * Applicants cannot approve documents.
* **UNT results**
  * Total score, two profile subjects from a configurable list of ordered combinations (never the same subject
    twice), optional score breakdown, certificate number and test year.
  * Officers verify the results or request a correction.
* **Catalog**
  * 4 faculties and 34 programs in the database, with TEXT program codes.
  * Program cards with search, filter and sort, plus the reason when a program cannot be chosen.
* **Eligibility**
  * Rules per program and admission year: minimum score, profile minimum, grant availability, quota, reference
    score, paid-study minimum, tuition, source note and verified flag.
  * Six results: incomplete, awaiting verification, eligible (review needed), potential grant, potential paid,
    ineligible.
  * There is no automatic "120 = grant" rule. A grant is only shown as an estimate when an admin configured grant
    data, and a disclaimer is always shown.
* **Status machine**
  * Six automatic statuses come from the data.
  * Applicant submission, then officer transitions with required comments, accept or reject, and enrollment
    completed (only when all documents are approved and UNT is verified).
  * Full history with actor and comment.
* **Officer dashboard**
  * Status tiles and a paginated, filterable application list.
  * Detail view with document preview and approve, correction or reject.
  * UNT review, transitions, review log, document queue and dormitory review.
* **Admin dashboard**
  * Statistics.
  * Editing for faculties, programs, rules (with copy to another year), subjects and combinations, the
    document checklist, deadlines, FAQ, announcements to all applicants, and settings.
  * Staff accounts, activation, one-time reset links, reset requests and a paginated audit log.
* **Notifications**
  * Notices for each event, deadline reminders (de-duplicated) and announcements.
  * Mark one as read, or mark all as read.
* **Help**
  * Public, searchable FAQ page and program catalog.
  * The assistant answers only from published FAQ entries and the applicant's own data, labels its source, and
    says when it has no answer.
* **Dormitory (optional)**
  * Requests are reviewed by an officer.
  * Capacity is checked inside a transaction, so places cannot be overbooked.
* **Honest password reset**
  * The page states that email is not configured.
  * Requests are recorded for admins, who issue a one-time link valid for 60 minutes.
* **Security**
  * Role and ownership checks on every route (IDOR-safe).
  * Rate limits on login, registration, checks, reset and the assistant.
  * CORS allow-list, CSP and security headers.
  * Uploads are never served statically.
  * Audit log of staff actions and file access.
* **Interface**
  * SDU-branded responsive UI with light and dark themes, consistent across all pages.

## 3. Files created or modified

**Created**
* `backend/lib/`: `migrations.js`, `catalog.js`, `workflow.js`, `eligibility.js`, `validators.js`,
  `rateLimit.js`, `env.js`
* `backend/routes/officer.js`
* `backend/scripts/`: `migrate.js`, `backup.js`
* `backend/tests/`: `helpers.js`, `auth.test.js`, `workflow.test.js`, `migration.test.js`,
  `clean-install.test.js`, and `fixtures/legacy-v1-university.db`
* `backend/.env.example`, `backend/.nvmrc`
* `frontend/js/`: `ui.js`, `dashboard.js`, `officer.js`, `admin.js`, `help-widget.js`
* `frontend/favicon.svg`
* Root: `package.json` (helper scripts), `.nvmrc`, `.gitignore`, `REPORT.md`

**Rewritten or modified**
* `backend/`: `server.js`, `db.js`, `seed.js`, `package.json`, `package-lock.json`, `middleware/auth.js`
* `backend/routes/`: `auth.js`, `profile.js`, `applications.js`, `documents.js`, `admin.js`
* `frontend/`: all 8 HTML pages, `css/main.css`, `js/api.js`, `js/validation.js`, `js/usermenu.js`
* `README.md`

**Removed:** the empty root `package-lock.json`.

## 4. Migrations and data preservation

* **How migrations run**
  * There are five versioned migrations (`001`–`005`), recorded in `schema_migrations`.
  * They run automatically when the database is opened, each in its own transaction, and can safely run again.
* **Backup first.** Before an existing database with users is changed, a full copy is written to
  `backend/data/backups/`.
* **Only additions.** Migrations add tables and columns and fill in new fields. No rows are deleted.
  * `full_name` is kept and split into first, last and middle name (including the "Last First Patronymic"
    order). The user is asked to confirm the split.
  * Programs of other universities are deactivated, not deleted. The old choice is kept in
    `legacy_program_id` and the applicant is asked to choose an SDU program.
  * Old ENT scores become UNT results marked "incomplete" until the profile subjects are added.
  * Old documents are linked to the new checklist, with their files, statuses and comments kept.
  * The legacy column `grant_confirmed` is kept but no longer used.
  * Existing passwords and staff accounts keep working.
* **Verification.** A v1 database was created by running the original code, then upgraded.
  `tests/migration.test.js` checks that:
  * every user, password hash, application, document, setting, program and FAQ entry is still there;
  * legacy users and staff can log in;
  * a backup was written;
  * running the migrations again changes nothing.
* **Browser check.** The same upgraded database was also checked in a browser:
  * KBTU applicant: legacy-program notice, name review, and the rejected photo with its comment ready for
    re-upload.
  * Legacy officer: sees all 3 applications.
* **Seed script.** `npm run seed` is now idempotent and non-destructive.

## 5. Setup steps

See `README.md` section 1:
1. `cd backend`
2. `rm -rf node_modules && npm install`
3. `cp .env.example .env`
4. Run `npm run secret` and set `JWT_SECRET` in `.env`.
5. `npm run seed`
6. `npm start`, then open <http://localhost:4000>.

The README also covers:
* Apple Silicon: rebuilding better-sqlite3 for arm64, checking `node -p process.arch`, and `npm run check-sqlite`.
* The JWT_SECRET requirement of at least 32 characters.

## 6. Environment variables (no values)

* **Required:** `JWT_SECRET` (at least 32 characters).
* **Optional:** `PORT` (4000), `JWT_EXPIRES_IN` (8h), `CORS_ORIGIN`, `DB_PATH`, `UPLOAD_DIR`, `TRUST_PROXY`,
  `SEED_ADMIN_PASSWORD`, `SEED_OFFICER_PASSWORD`, `SEED_APPLICANT_PASSWORD`.
* **Tests only:** `SKIP_MIGRATION_BACKUP`, `RATE_LIMIT_OFF`.

`backend/.env` is loaded automatically. Variables already set in the environment take precedence over it.

## 7. Tests run and results

All tests ran on Linux x64 with Node v22.22.0 and better-sqlite3 12.11.1 (SQLite 3.53.2).

* **`npm test`: 33 tests, 33 passed, 0 failed.** They cover the 20 required scenarios:
  * registration, duplicates and login;
  * uploads (valid, invalid format, spoofed content, oversized);
  * UNT, including the same subject twice;
  * SDU-only programs and incompatible combinations;
  * persistence;
  * eligibility rules and the grant disclaimer;
  * officer correction with notification and re-upload;
  * IDOR and role escalation;
  * admin configuration;
  * progress;
  * migration of a legacy database;
  * clean install.

  Additional tests cover token revocation, deactivation, the reset link, the transition rules, dormitory capacity
  and officer pagination.
* **Browser test (Playwright + Chromium) on a fresh database**, one full journey:
  1. Register with an invalid IIN, which is rejected, then a valid one.
  2. Upload a spoofed PDF, which is rejected, then the 5 required documents.
  3. Enter UNT results. The second-subject list shows only the allowed combinations.
  4. Choose a faculty and a program. Unavailable programs show their reasons.
  5. View the assessment and submit. The status survives a page reload.
  6. Ask the assistant a question.
  7. Officer: search, request a correction on one document, approve the others, verify UNT.
  8. Applicant: re-upload the corrected file while the application is under review.
  9. Officer: approve it, move to final decision, accept.
  10. Admin: open all 12 pages, edit an admission rule, send an announcement, submit invalid settings (rejected).
  11. Mobile (390 px): log in and check the overview, the application status "Accepted" and the help page.
     There is no horizontal overflow.

  No JavaScript errors appeared. The only failed requests were the two invalid submissions the test made on
  purpose.
* **Browser test on the upgraded legacy database**, as described in section 4.
* **Not tested:** macOS itself. The Apple Silicon fix follows from the root cause (a Windows binary in
  `node_modules`) and from better-sqlite3 publishing darwin-arm64 binaries, but it was not run on a Mac here.

## 8. Limitations

* **No email or SMS delivery.** Password resets go through an administrator, and notifications appear only
  inside the platform.
* **Rate limiting is in memory.** It is per process and resets when the server restarts. Use a shared store
  if you run several server processes.
* **Assistant.** It is keyword matching over the FAQ, not an AI model, and it is labelled that way.
* **Interface language.** The interface is in English only. Strings are kept per page, ready for Kazakh and
  Russian translations.
* **Ranking.** Grant estimates rank applicants only among users of this platform. The official national grant
  competition is not modelled.
* **Uploads.** There is no virus scanning of uploaded files.
* **Old files.** Files uploaded by v1 whose file is missing on disk show "no longer on the server" when opened.
* **One application per applicant per admission cycle.**

## 9. SDU data that still needs official verification

All of these values are editable by administrators. Applicants see them labelled "Unverified" or "placeholder":

* Faculty assignment, names and codes of the 34 programs. Code `6B0150` (Physics) looks truncated.
* UNT subject combinations accepted by each program (the 12 combinations were seeded as illustrative data).
* Minimum scores: placeholders of 50, or 75 for pedagogy and law.
* Grant availability, quotas and reference scores: unknown and not configured.
* Tuition fees: not configured.
* Deadlines: the seed creates demo dates marked "(demo date)".
* The document checklist: the medical certificate form (075/u or 086/u) and the photo format.
* The address and office hours for submitting original documents.
* Creative or special exams, for example for Journalism.
