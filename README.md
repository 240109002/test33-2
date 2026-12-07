# SDU Smart Enrollment

Online admissions platform for bachelor's applicants of **Suleyman Demirel University (SDU), Kazakhstan**.

Applicants register, upload documents, enter UNT results, choose a faculty and a program, see a transparent
preliminary eligibility assessment and track their application until the final decision. Admission officers review
documents, UNT results and applications. Administrators configure the catalog, admission rules, checklist,
deadlines, FAQ, staff accounts and settings.

| Part | Technology |
|---|---|
| Backend | Node.js 20–26 (tested on 22), Express 4 |
| Database | SQLite through `better-sqlite3` (one file: `backend/data/university.db`) |
| Frontend | Plain HTML, CSS and JavaScript, served by the backend (no build step) |
| Auth | JWT (bcryptjs password hashes), roles `applicant`, `officer`, `admin` |
| Uploads | multer, stored privately in `backend/data/uploads/` (never served statically) |

---

## 1. Setup

### 1.1 Requirements

* **Node.js 22 LTS** (any version from 20 to 26 works). `nvm use` picks up `.nvmrc`.
* No database server is needed.

### 1.2 First start

```bash
cd backend
rm -rf node_modules          # important if you copied node_modules from another computer (see 1.3)
npm install                  # installs and compiles better-sqlite3 for YOUR computer
cp .env.example .env
npm run secret               # prints a random 96-character value
#   open .env and paste it:  JWT_SECRET=<that value>
npm run seed                 # creates the first admin and officer accounts (prints passwords once)
npm start                    # http://localhost:4000
```

Open <http://localhost:4000>. Applicants register themselves. Staff log in with the accounts printed by
`npm run seed` (`admin@sdu-enroll.local`, `officer@sdu-enroll.local`). To choose those passwords yourself, set
`SEED_ADMIN_PASSWORD` and `SEED_OFFICER_PASSWORD` in `.env` before running the seed. `npm run seed:demo` also
creates a demo applicant `applicant@sdu-enroll.local`.

From the project root, `npm run setup`, `npm start`, `npm test` and `npm run seed` do the same through `backend/`.

### Faculty pictures

Admin → Faculties → Add / Edit → **Picture** uploads the picture shown to applicants (JPG, PNG or WEBP, up to 2 MB).
Files are kept in `backend/data/uploads/faculties/`.

### Sign-in security

* Five wrong passwords in a row lock the account for 15 minutes (the last two attempts show a warning). A password
  reset or Admin → Users → **Unlock** lifts the lock.
* A session ends after 30 minutes without activity. Two minutes before, a dialog offers "Stay signed in".

### Sprint 5 AI Assistant

The applicant sidebar has an **AI Assistant** tab. The model classifies each question, and the server answers using the signed-in applicant's current data or the published FAQ. When the model is unavailable, built-in question matching and FAQ search still work. The chat keeps messages in the open page.

To connect a local model, install and open [Ollama](https://ollama.com/download) on the computer running the backend. In a terminal, run:

```text
ollama pull qwen2.5:3b
```

Add these settings to your existing `backend/.env`, then restart the backend:

```dotenv
ADMISSIONS_AI_BASE_URL=http://127.0.0.1:11434/v1
ADMISSIONS_AI_MODEL=qwen2.5:3b
ADMISSIONS_AI_API_KEY=
```

To use a hosted OpenAI-compatible provider, set its base URL, a model ID available to your account, and its API key in the same fields. For OpenRouter the base URL is `https://openrouter.ai/api/v1`. A hosted provider receives the question text after common numeric identifiers and email addresses are masked. Application records and uploaded documents stay on the backend. These settings are separate from the document checker.

Sign in as an applicant, open **AI Assistant** and ask **What documents am I missing?**. A question request with `mode: "model"` in the response indicates that the provider returned a recognized topic. `mode: "fallback"` indicates that built-in matching or FAQ search handled it.

### 1.3 macOS on Apple Silicon (M1/M2/M3/M4): "better_sqlite3.node … wrong architecture"

`better-sqlite3` is a native module. Its compiled file in `node_modules` only works on the operating system and
CPU it was built on. The `node_modules` folder in the original project archive had been built on Windows, so on a
Mac it fails with errors such as `mach-o file, but is an incompatible architecture`, `not a valid Win32 application`
or `invalid ELF header`. The fix is to rebuild it for your Mac, not to change the database:

```bash
cd backend
rm -rf node_modules
npm install            # downloads/compiles the arm64 build for your Node version
npm run check-sqlite   # should print: better-sqlite3 OK, SQLite 3.x on darwin arm64 Node v22.x
```

If it still fails:

* Check that Node itself is native arm64: `node -p process.arch` must print `arm64`. If it prints `x64`, you
  are running an Intel Node through Rosetta; install the arm64 build of Node 22 (from nodejs.org or `nvm install 22`
  in a non-Rosetta terminal) and run `npm install` again.
* After switching Node versions, run `npm run rebuild-sqlite` (`npm rebuild better-sqlite3`).
* If npm has to compile from source, install the Xcode command line tools: `xcode-select --install`.

Never copy `node_modules` between computers; always run `npm install` on the machine that runs the server.

### 1.4 JWT_SECRET must be at least 32 characters

The server refuses to start without a `JWT_SECRET` of 32 or more characters, because a short secret lets anyone
forge login tokens. Put it in `backend/.env` (loaded automatically) or export it in the shell:

```bash
export JWT_SECRET="$(node -e "console.log(require('crypto').randomBytes(48).toString('hex'))")"
```

Changing the secret signs everyone out (their tokens become invalid); nothing else is affected.

---

## 2. Environment variables

Set them in `backend/.env` (see `backend/.env.example`) or in the environment. Values already set in the
environment win over `.env`.

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `JWT_SECRET` | **yes** | — | Token signing secret, at least 32 characters |
| `PORT` | no | `4000` | HTTP port |
| `HOST` | no | all interfaces | Empty: phones and laptops on the same Wi-Fi can open the site (the start line prints the address). `127.0.0.1`: this computer only |
| `JWT_EXPIRES_IN` | no | `8h` | Session length (`jsonwebtoken` format, e.g. `2h`, `1d`) |
| `SESSION_IDLE_MINUTES` | no | `30` | A session that is not used for this many minutes ends (the browser also warns and signs out) |
| `CORS_ORIGIN` | no | `http://localhost:4000` | Comma-separated origins allowed to call the API from another host |
| `DB_PATH` | no | `backend/data/university.db` | SQLite file (relative paths are relative to `backend/`) |
| `UPLOAD_DIR` | no | `backend/data/uploads` | Private upload folder |
| `TRUST_PROXY` | no | — | Express `trust proxy` value when running behind nginx etc. |
| `LOG_REQUESTS` | no | on | `0` hides the per-request terminal log (time, method, path, status, duration, user id/role; no bodies or tokens) |
| `SEED_ADMIN_PASSWORD`, `SEED_OFFICER_PASSWORD`, `SEED_APPLICANT_PASSWORD` | no | random | Passwords for accounts created by `npm run seed` |
| `SKIP_MIGRATION_BACKUP` | no | — | `1` skips the automatic pre-migration backup (tests only) |
| `RATE_LIMIT_OFF` | no | — | `1` disables rate limiting (tests only, never in production) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS` | no | port `587`, secure when port is `465` | SMTP server for password reset and email change codes. Empty `SMTP_HOST` = no email is sent |
| `MAIL_FROM` | no | `SMTP_USER` | Sender, e.g. `SDU Smart Enrollment <you@gmail.com>` |
| `APP_URL` | no | `http://localhost:<PORT>` | Address of the site used in email links (never taken from the request) |
| `OLLAMA_URL` | no | `http://127.0.0.1:11434` | Ollama for the document check and UNT reading. Only this computer (see `OLLAMA_ALLOW_LAN`) |
| `OLLAMA_VISION_MODEL` | no | `qwen2.5vl:7b` | Vision model (`qwen2.5vl:3b` for smaller computers, `llama3.2-vision:11b`) |
| `OLLAMA_TIMEOUT_SEC` | no | 180 | Seconds to wait for one answer |
| `OLLAMA_ALLOW_LAN` | no | — | `1` = Ollama may run on a private network address (192.168.x.x) |
| `AI_DOC_CHECK` | no | on | `off` turns the AI document check off |
| `AI_FALLBACKS` | no | — | `off` switches Anthropic's server-side fallback off |

Do not commit `.env`, the database or the upload folder (see `.gitignore`).

---

## 3. Existing data, migrations and backups

* The schema is upgraded by versioned migrations in `backend/lib/migrations.js`, recorded in the
  `schema_migrations` table. They run automatically when the server (or any script) opens the database, each in its
  own transaction, and are idempotent. `npm run migrate` applies them and prints a summary.
* **Before the first migration touches an existing database that has users, a full copy is written to
  `backend/data/backups/university-before-<migration>-<time>.db`.** `npm run backup` makes a copy at any time
  (safe while the server runs).
* Migrations only **add** tables and columns and fill new columns. Nothing is deleted:
  * `full_name` is kept; first, last and middle names are split from it and the user is asked to confirm them.
  * Programs of other universities (KBTU, KazNU, ENU, AITU, MNU) are deactivated, not deleted. Applications that
    pointed to them keep the old choice in `legacy_program_id` and the applicant is asked to choose an SDU program.
  * Old UNT scores become UNT results with status "incomplete" until the applicant adds the profile subjects.
  * Old documents are linked to the new checklist; their files, statuses and comments are kept.
  * The old `grant_confirmed` column is kept but no longer used (the old "120 points = grant" rule was removed).
* `npm run seed` never deletes or overwrites rows; it only inserts missing staff accounts and FAQ entries.
* Existing staff accounts from older databases keep their passwords. **If your database still has the old demo
  accounts (`officer123`, `admin123`), change those passwords now** (Profile → Password).
* To start completely fresh, stop the server and move `data/university.db` away yourself; the application never
  deletes it.

---

## 4. Features

**Applicants** (`dashboard.html`): six-step flow Registration → Documents → UNT results → Faculty & program →
Eligibility → Tracking, with real progress calculated from the database, next-step tasks, deadlines with
reminders, notifications with unread counts, optional dormitory request, and a searchable Help & FAQ page.

* Registration: first/last/middle name, IIN (date, century digit and check digit validated), Kazakhstan phone,
  email, password + confirmation. IIN and email are unique; email is case-insensitive.
* Documents: configurable checklist; PDF, JPG, JPEG, PNG only; size limit (default 10 MB); file content is checked
  (magic bytes), files get random names and are only downloadable by the owner and staff. Rejected or returned
  documents can be replaced (also while the application is under review); every version is kept. The page is a
  grid of document tiles that fits one screen; choosing a file uploads it straight away (no separate Upload
  button). File names keep non-Latin letters (Cyrillic etc.); migration 009 repairs names that older versions
  stored garbled.
* UNT: total score (whole number 0–140, empty until saved, never clamped), two profile subjects from the
  configured combination list (never the same subject twice), optional score breakdown, certificate number
  (exactly 9 digits, stored as text so leading zeros stay), test year fixed to 2027; verified by an officer.
* Faculties and programs: the faculty cards show each faculty's emblem (`frontend/img/faculty-*.png`);
  4 faculties and 34 programs stored in the database with text program codes; search,
  filter, sort and an explanation for every unavailable program.
* Eligibility: categories per program and admission year, from the thresholds stored in the database:
  **A** meets the published grant threshold, **B** meets the paid threshold but not the grant threshold,
  **C** meets both, **D** below the thresholds or subject combination not accepted, **E** cannot be determined
  (thresholds missing, outdated or not verified for the year, or an entrance exam still to be checked).
  Only rules with status "verified" and a source link give A–D. The categories stay internal; applicants see a
  compact results card (UNT score, program, the grant and paid thresholds only when verified for the year, and
  meets / below for each) with one of four statuses: **Meets published threshold**, **Below published
  threshold**, **Awaiting threshold verification** (category E with unverified thresholds) or **Additional review
  required** (an entrance exam or a subject-combination mismatch). The applicant page answers in one word:
  **Grant**, **Paid**, **Below threshold**, **Not eligible** or **Not known yet**, with the line "By the 2027
  thresholds" (verified rules) or "By the latest published thresholds" (values from `program_threshold_history`
  while the current year is not verified), next to the UNT score, the program and the two thresholds it used. It is
  computed on the server (`fundingOutlook` in `backend/lib/eligibility.js`) and is not an admission or grant
  decision. A calculator next to it checks any program and score without saving. The page fits one laptop screen.
* Deadlines: cards in date order with the date range, who it applies to and one sentence. The 2027 calendar
  has exact demo dates from migration 008 (20 July application and document upload … 25 August dormitory
  move-in). They are stored as "Unverified", are not official SDU dates, and an administrator edits them in
  Admin → Deadlines. The page shows one deadline at a time so it never needs scrolling: it opens on the next
  open deadline, Previous / Next (bottom corners), the dots, the timeline pins, the arrow keys and a swipe move
  between them. It has a live countdown, a progress bar, a personal "Mark as done" checklist saved per applicant in the database
  (`deadline_marks`, `PUT /api/me/deadlines/:id/done`), and calendar export (.ics per deadline or for all open
  ones, with a reminder 3 days before, plus a Google Calendar link). There is no separate UNT-entry deadline.
* Look: deep-navy navigation with orange accents and serif headings after sdu.edu.kz; the SDU emblem is the
  brand mark (sidebar, home, login, browser tab) and the full SDU logo is on the home and login pages.
* One screen per page: Overview (greeting, percentage and the progress checklist only), Documents, Deadlines,
  Notifications, Faculty, UNT results, Eligibility, Profile and Submit & track fit a laptop screen (checked at 1280×720, 1366×680, 1440×820,
  1536×760, 1920×960) without scrolling. Notifications are paged to the screen height: "More" shows older ones in
  place of the current page, "Newer" goes back. Phones scroll as usual.
* Navigation: a collapsible icon rail (64 px) that widens on hover or keyboard focus and pushes the content
  instead of covering it; groups Main / Application / Services (one "Faculty & program" item); on
  phones it opens from the menu button and closes on outside tap, Escape or choosing a page.
* Home page (`index.html`): a full-screen hero over the SDU campus photo (`frontend/img/`) with a dark-blue
  gradient, a heading, Apply now and Log in buttons and the contact footer. There are no forms on it: Apply now opens `login.html#register`, Log in opens `login.html`. Pages that
  need a session send signed-out visitors to `login.html`; logging out returns to the home page.
* Account: the top-right menu holds My application, Profile, Notifications, Deadlines, Application summary,
  Help & FAQ and Log out (the only logout link). The IIN is masked to its last 4 digits. Next to it a moon / sun
  button switches the light and dark theme on every signed-in page; the choice is saved on the account
  (`PUT /api/profile/preferences`). The text-size setting was removed; old `preferences.html` links go home.
* Profile (`account.html`, fits one screen): photo, name, "Member since", verification and the number of signed-in
  devices on the left; personal details and password on the right, over a soft SDU campus photo background. The profile photo is cropped to a square in the browser and stored in the
  private upload folder (`data/uploads/avatars`), never in a public folder. Only its owner can load it
  (`GET/PUT/DELETE /api/profile/avatar`, JPG or PNG checked by content, 2 MB max); it also shows in the header.
* Submission and tracking: summary of the application and what is still missing. Until the decision the applicant
  can still change everything: UNT results, faculty and program (with a confirmation) and documents. Changing
  UNT results, faculty or program takes the application back from review (status history comment, notification
  "Submit your application again"), so the office never reviews data that is still moving; it is then submitted
  again. Replacing a document keeps it in review. After accepted / rejected / enrollment completed nothing can be
  changed.
* Faculty & program: the four faculty cards stay on the page; Choose opens that faculty's programs in a window in
  front of them (search, "show the ones you can't choose" with the reason, Esc / × / click outside closes it).
  Choosing a program saves the faculty and the program together (`PUT /api/me/program`). The old Program page
  is gone; `#/program` links open this page. Changing the UNT profile subjects clears the faculty and program
  (with a warning first) and the step turns grey; a new score with the same subjects keeps them.
* 6B03205 Multimedia and AI Journalism accepts one subject pair, Kazakh Language + Kazakh Literature (migration
  011, chosen by the project owner because SDU lists only a creative exam). Admins can change it in Programs.
* Document validation (round 14), in two steps:
  1. Instant checks without AI (`backend/lib/doc-checks.js`), before anything is saved: the file is complete (not
     cut off), a picture is at least 400 px on the shorter side (200 px for the 3×4 photo; the browser checks this
     too, before uploading), a PDF has no password, and it is not the same file as another of the applicant's
     documents or the very file that was sent back for correction. Each failure has its own message.
  2. AI check (`backend/lib/doc-ai.js`) by a vision model in **Ollama on this computer** (`backend/lib/ollama.js`,
     default `qwen2.5vl:7b`). Documents carry personal data, so they are never sent to a cloud service: an
     `OLLAMA_URL` that is not localhost is refused (`OLLAMA_ALLOW_LAN=1` allows a computer in your own network).
     The model is told what each document looks like (from the owner's samples) and is given the applicant's name
     and IIN to compare. Results: right document + right person + high confidence → **approved automatically** (an
     `ai` entry in the review log and a notification); wrong document, unreadable or **someone else's document** →
     the applicant sees why and chooses another file or "Upload anyway" (then an officer decides); anything unclear →
     "under review" for an officer. Officers can change every automatic decision; admins can turn automatic approval
     off. From a PDF the scanned pages and the text layer are sent. When Ollama is not running (or
     `AI_DOC_CHECK=off`) files are saved with "AI check off" for the admissions office, never with a fake pass.
  3. **Fill UNT results from the certificate** (`backend/lib/unt-extract.js`, `POST /api/me/unt/from-certificate`):
     on UNT results, "Read certificate" reads the uploaded UNT certificate (a testing-center PDF directly from its
     text, a photo or scan with Ollama) and fills in the total score, the two profile subjects (Russian/Kazakh names
     such as Математика, Қазақ әдебиеті mapped to the project's subjects), the 9-digit ТЖК/ИКТ. Nothing is saved
     until the applicant presses Save; a warning shows when the subject scores do not add up to the total or the
     year is not the admission year.
* Email notifications (rounds 14–15): every applicant notification is also emailed, in five types: deadline
  reminders (a few days before, 1 day before and on the day), documents (uploaded, approved, correction needed, all
  in), application (UNT saved or checked, program chosen, submission, every status change, dormitory),
  announcements, and account (account created, email changed). Each notification is emailed once (`notifications.email_status`), failed emails are retried
  hourly (3 tries). Notifications → "Email notifications" turns each type on or off; in-app notifications keep
  arriving. Needs the SMTP settings.
* FAQ search (round 14): `frontend/js/faq-search.js` is shared by the browser and the server. Results appear while
  typing (no server round trip), best answer first and opened, matched words highlighted. It finds word beginnings
  ("doc"), small typos ("dedline"), and common Russian/Kazakh words ("пароль забыл", "ҰБТ", "общежитие"). Topics
  on the left filter by category, "Popular" lists the most read answers, "Was this helpful?" counts votes. On a
  computer (900 px wide and up) the Help page fills the window and only the answer list scrolls. When nothing is
  found the page says so and shows the admissions office contacts entered in Settings. Searches that found nothing are
  stored (words only, 90 days) and shown to admins under FAQ → "Searches with no answer" with "Add answer". Press
  `/` to jump to the search box. 31 FAQ entries in total (round 15 added 16) describe how the platform works (no SDU rules invented).
* Profile: Save changes first shows what will change (old → new) and asks to confirm; nothing changed → "Nothing
  to save". The SDU main building is the cover photo behind the profile picture.
* Step tracker: green = done, orange = the step you are on (the current page, or the first open step on other
  pages), grey = still to do. The deadline timeline and dots use the same colours (done, next, later).
  The status history is still recorded in `application_status_history` (officers see it) but is no longer shown
  on the applicant page.

**Officers** (`officer.html`): status tiles, paginated and filterable application list, application detail with
document preview, approve / request correction / reject (comment required), UNT verification, status transitions
(comment required where it matters), document queue and dormitory requests with capacity control.

**Administrators** (`admin.html`): faculties, programs, admission rules per year (copyable to the next
year), UNT subjects and combinations, document checklist, deadlines, FAQ, announcements, settings, staff accounts,
account activation, one-time password reset links, reset requests and an audit log.

**Status flow**: `draft → documents_pending → documents_under_review / documents_correction → unt_submitted →
program_selected` are set automatically from the data. The applicant submits (`eligibility_review`, shown as "Under
review"). From there an officer accepts, rejects (reason required) or returns it (`documents_correction`).
Asking to correct a document or the UNT results during the review also returns the application, so the applicant
fixes it and submits again. `accepted` and `enrollment_completed` require all required documents approved and the
UNT results verified. Since round 15 there is no separate `awaiting_final_decision` step; older applications in that
status can still be decided. Every change is recorded with actor and comment.

**Animations**: two MIT libraries served by this server, used from `frontend/js/motion.js` (helpers in
`window.SiteMotion`). Anime.js v4 (`frontend/js/vendor/anime.umd.min.js`) animates pages, cards, windows,
notifications, the deadline timeline, the review log, the check mark on a document card after an upload, the UNT
score counter, the notification bell and the theme switch. Motion v14 (`frontend/js/vendor/motion.umd.min.js`,
motion.dev) makes blocks below the screen appear as they are scrolled into view, draws a thin scroll-progress line
on long pages and gives buttons a spring when pressed. Animations are visual only, end in the normal CSS state, are
off with the system "reduce motion" setting, and the site works without either file.

**Password reset by email**: "Forgot password?" asks for the IIN or email. If SMTP is configured, a 6-digit
one-time code is emailed to the address the account was registered with (valid 15 minutes, stored only as a salted
SHA-256 hash, a new request replaces the old code, at most one email per account per minute, locked after 5 wrong
tries). The applicant types the code on the same page, then chooses a new password there, so the email contains no
link to the server. The page answers the same for unknown accounts, and the new password signs the account out
everywhere. Without SMTP the request is only recorded and the page says so; administrators can still create a
one-time link (valid 60 minutes) on the Users page.

**Changing the email address**: the email field on the profile is read-only; "Change" asks for the new address and
the current password and emails a 6-digit code to the new address (same rules as the reset code: 15 minutes, salted
hash, one email per minute, locked after 5 wrong tries). The account keeps the old address until the code is
entered; then the address changes, a notification is added and the old address gets an "Your email was changed"
message with the new address partly hidden. A pending change can be cancelled. Needs SMTP; without it the dialog
says so and nothing changes.

**Signed-in devices**: every login creates a row in `user_sessions` (browser and system from the User-Agent, IP,
time, last activity) and the token carries its id, so each device can be signed out on its own. The profile shows
the count; "Manage" lists the devices with "This device", lets you sign out one of them, or "Sign out of all other
devices" (this device stays signed in). Logging out ends only this device; changing the password ends the other
devices; a password reset ends all of them. Tokens issued before this version keep working until they expire.

## 5. Tests

```bash
cd backend
npm test
```

Runs 67 API tests with Node's built-in test runner (emails go to a small local SMTP server and the AI check to a local stand-in for Ollama, so no real email or API call is made). Each test file uses its own temporary database and upload
folder, so `data/university.db` is never touched. `tests/migration.test.js` upgrades
`tests/fixtures/legacy-v1-university.db`, a database created by the original v1 code with synthetic people only,
and checks that every user, application, document and setting survives.

---

## 6. Project structure

```
backend/
  server.js             Express app: security headers, CORS, routes, static frontend
  db.js                 Opens SQLite, v1 tables, pre-migration backup, runs migrations, notify()/audit()
  seed.js               Idempotent, non-destructive bootstrap data
  lib/
    migrations.js       Versioned migrations 001–014 (schema_migrations)
    mailer.js           SMTP email (nodemailer), configured only from .env
    codes.js            6-digit one-time codes (salted hash, attempts, expiry)
    device.js           Browser / system names from the User-Agent for the device list
    doc-ai.js           AI document check (Ollama on this computer)
    ollama.js           Local Ollama client (localhost only)
    unt-extract.js      Reads UNT results from the uploaded certificate
    filenames.js        Repairs upload file names stored garbled by older versions (used by upload and migration 009)
    catalog.js          SDU faculties, programs, subjects, combinations, checklist, FAQ (initial data)
    workflow.js         Status machine, checklist, progress, tasks, deadlines, applicant view
    eligibility.js      Eligibility assessment (internal categories A–E, applicant statuses)
    official-sdu.js     Official SDU data (migration 006) and 2027 planning estimates (migration 007)
    validators.js       IIN, names, phone, email, password validation and normalisation
    rateLimit.js        In-memory rate limiter
    env.js              Loads backend/.env
  middleware/auth.js    JWT verification, roles, token revocation, device sessions
  routes/               auth, profile, applications (applicant + public), documents, officer, admin
  scripts/              migrate.js, backup.js, send-test-mail.js (npm run mail:test)
  tests/                API tests and the legacy database fixture
  data/                 university.db, uploads/, backups/   (not committed)
frontend/
  index.html            Home page (hero, no forms)
  login.html            Log in / register
  img/                  Campus photo used on the home and login pages
  dashboard.html        Applicant portal (js/dashboard.js)
  officer.html          Admissions office (js/officer.js)
  admin.html            Administration (js/admin.js)
  account.html          Profile and password (js/account-security.js: email change, signed-in devices)
  preferences.html      Redirect for old links (the theme is the header button)
  forgot-password.html  Reset by emailed code (or an admin's one-time link)
  help.html             Public Help & FAQ and program catalog
  documents.html        Redirect to the documents step
  css/main.css          SDU design system (light and dark theme, responsive)
  js/api.js, ui.js, validation.js, usermenu.js, sidebar.js, help-widget.js, motion.js (animations with Anime.js and Motion; libraries in js/vendor/)
```

### API overview

| Area | Endpoints |
|---|---|
| Public | `GET /api/health`, `GET /api/public/info`, `GET /api/faq?q=`, `POST /api/assistant/ask` |
| Auth | `GET /api/auth/check`, `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/session`, `POST /api/auth/logout`, `POST /api/auth/forgot`, `POST /api/auth/reset/verify`, `POST /api/auth/reset`, `GET /api/auth/sessions`, `DELETE /api/auth/sessions/:id`, `POST /api/auth/sessions/sign-out-others` |
| Profile | `GET/PUT /api/profile`, `PUT /api/profile/password`, `PUT /api/profile/preferences`, `GET/PUT/DELETE /api/profile/avatar`, `POST/DELETE /api/profile/email`, `POST /api/profile/email/confirm` |
| Applicant | `GET /api/me`, `GET /api/me/history`, `GET /api/me/unt-options`, `PUT /api/me/unt`, `GET /api/faculties`, `PUT /api/me/faculty`, `GET /api/programs`, `GET /api/programs/:id`, `PUT/DELETE /api/me/program`, `POST /api/me/submit`, `POST/DELETE /api/me/dorm`, `GET /api/eligibility/check?program_id=&score=` |
| Documents | `GET /api/documents`, `POST /api/documents/upload` (400 `BASIC_CHECK` with `check` = too_small / incomplete / encrypted / duplicate / same_as_rejected; 422 `AI_CHECK_FAILED` when the AI check doubts the file or the name does not match; `ai_override=1` uploads it anyway), `DELETE /api/documents/:id`, `GET /api/documents/:id/file`, `GET /api/documents/:id/history`, `PATCH /api/documents/:id` (staff) |
| Notifications | `GET /api/notifications`, `GET /api/notifications/unread-count`, `PATCH /api/notifications/:id/read`, `POST /api/notifications/read-all`, `GET`/`PUT /api/profile/email-notifications` |
| FAQ | `GET /api/faq?q=&category=` (ranked, with matched `terms`), `POST /api/faq/:id/view`, `POST /api/faq/:id/vote`, `POST /api/faq/missed`, `GET /api/admin/faq/missed` (admin) |
| Officer | `GET /api/officer/summary`, `GET /api/officer/applications`, `GET /api/officer/applications/:id`, `POST …/:id/transition`, `PATCH …/:id/unt`, `GET /api/officer/documents`, `GET /api/officer/dorm`, `PATCH /api/officer/dorm/:id` |
| Admin | `/api/admin/` badges, settings, faculties, subjects, combinations, programs, `programs/:id/rules/:year`, `programs/:id/threshold-history`, `rules/copy`, document-requirements, `deadlines?year=`, faq, announcements, users, `users/:id/reset-link`, password-resets, audit |

---

## 7. SDU data that must be verified

Migration `006_official_thresholds_and_deadlines` loads data read from sdu.edu.kz on 2026-10-15
(`backend/lib/official-sdu.js`):

* Program codes corrected to the official list: `6B0150` → `6B01503` Physics, `6B01506` → `6B01502` Chemistry,
  `6B01802` → `6B01801` Social Pedagogy. Existing applications keep their program.
* Subject combinations taken from the group headings on https://sdu.edu.kz/ru/admission/.
* Published grant and paid thresholds from each program page, stored as history because no page states the
  admission year. The 2027 rule of every program is "needs verification" (or "not published" for Physics and
  Mathematics (pedagogical), whose pages could not be read). An administrator enters the 2027 values and marks
  them verified with a source link once SDU publishes them.
* 2027 deadlines were "To be announced" in 006; no 2027 dates were published. Migration `007_deadline_estimates`
  replaces the untouched milestones with month-level planning estimates (badge "Estimated"), deactivates (does
  not delete) "Final documents and enrollment confirmation", the separate creative-exam row (merged into
  "Additional entrance examinations, where applicable") and the demo Document upload / Program selection rows
  that carried invented days. Rows an administrator has edited are left unchanged.
* Migration `008_deadline_dates_and_marks` gives the untouched 2027 estimate rows exact demo dates in ascending
  order, adds "Dormitory move-in" (25 August 2027) and creates the `deadline_marks` table. The dates are
  illustrative, status "Unverified"; replace them with SDU's dates when they are published.
* Migration `009_repair_upload_file_names` restores upload file names with non-Latin letters that older versions
  stored garbled (for example `Ð¿Ð°Ñ…` back to `паспорт.png`). Only the `file_name` text changes; files, statuses
  and every other value stay as they are, and other names (including real Latin-1 names such as `café.pdf`) are
  left alone.
* Migration `010_user_avatar` adds two empty columns to `users` (`avatar_file`, `avatar_updated_at`) for the
  profile photo. Nothing else changes.
* Migration `011_journalism_subject_pair` links 6B03205 Multimedia and AI Journalism to Kazakh Language + Kazakh
  Literature, only if the program has no subject pair yet. SDU publishes only a creative exam for it, so this
  pair is the project owner's choice, not SDU data.
* Migration `012_document_ai_check` adds empty `ai_*` columns to `documents` for the AI check result.
* Migration `013_password_reset_code_attempts` adds an `attempts` counter (default 0) to `password_resets`.
* Migration `014_sessions_and_email_change` creates two new empty tables, `user_sessions` (signed-in devices) and
  `email_changes` (pending email changes). Existing tables are not changed.
* Migration `015_notification_email` adds empty columns to `notifications` (`category`, `email_status`,
  `email_attempts`, `emailed_at`). Old notifications have no category and are never emailed.
* Migration `016_ai_decisions_faq_search` adds `settings.ai_auto_approve` (on), `documents.sha256` and
  `documents.ai_auto_decided`, view and helpful counters on `faq`, a new empty table `faq_searches`, and ten FAQ
  entries about how the platform works (inserted only if a question with the same text does not exist).
* Migration `017_more_faq` adds 16 more FAQ entries the same way (existing and edited questions are kept).
* Migration `018_single_review_step` updates the FAQ answer about statuses (only if it was not edited).

Still to verify: faculty assignment of each program (SDU's own school names differ from the four faculties used
here), grant quotas, tuition fees, the document checklist and the submission address and hours.
