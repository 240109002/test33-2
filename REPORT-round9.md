# SDU Smart Enrollment: round 9 report

Built on round 8 (`REPORT-round8.md`). SQLite and better-sqlite3 are kept; nothing is deleted or reset. One new
migration (`010_user_avatar`) only adds two empty columns.

## What changed

| Request | Done |
|---|---|
| Overview: remove "Your application has been submitted. We will notify you about every change." | Removed. |
| Documents: remove "Your application is under review, so only documents that need correction can be replaced." | Removed. Documents can now be replaced while the application is under review (see below). |
| Choose a program: remove "Programs of the selected faculty that accept your profile subjects …" | Removed. |
| Eligibility: remove the lead, the note "Assessment is based on …", "Thresholds for 2027 are pending confirmation …" and the Historical reference block | All removed. |
| Eligibility: just say grant or paid | The card opens with one word: **Grant**, **Paid**, **Below threshold**, **Not eligible** (with the reason, e.g. subject mismatch) or **Not known yet**, plus "By the 2027 thresholds" or "By the latest published thresholds", then the UNT score, program and the grant / paid thresholds used. Computed on the server (`fundingOutlook`, `backend/lib/eligibility.js`) from the thresholds in the database; nothing is invented. The calculator shows the same word. |
| Change everything even after Submit | Until a decision is made the applicant can change UNT results, faculty and program (and remove the program) and replace documents. A confirmation explains that changing UNT / faculty / program takes the application back from review; then it must be submitted again. Choosing the same faculty / program or saving identical UNT results changes nothing. After accepted / rejected / enrollment completed the server still refuses changes (409). |
| Eligibility without scrolling | Two columns: the answer on the left, the calculator on the right. |
| Profile without scrolling, set a photo | Two columns: photo, name, verification and creation date on the left; personal details and password on the right. Upload / Change photo (or the orange camera button) crops the photo to a square in the browser; Remove deletes it. The photo also replaces the initial in the header on every page. |
| Preferences out of the menu, theme at the top, no text size | Preferences is gone from the account menu (applicant, officer and admin). A moon / sun button next to the account menu switches light / dark on every signed-in page and saves it on the account. Text size was removed (everyone gets the normal size). Old `preferences.html` links go home. |
| Step tracker: green / orange / grey | Done steps are green, the step you are on is orange (on Faculty it is Faculty, on Program it is Program; on other pages it is the first open step), the rest are grey. Changing the faculty clears the program, so Program turns grey and Faculty stays orange. |
| Deadline tracker: green / orange / grey | Done deadlines are green, the next open one is orange, later ones grey, on the timeline and on the dots. The deadline you are looking at is larger with a ring. |

Also fixed while doing this: the UNT page now fits at 1366 × 680 (empty space reserved for error messages is
not kept any more), the card header line was too bright in the dark theme, and the profile header on phones no
longer pushes the account menu off the screen.

## How changing after Submit works (server)

* `backend/lib/workflow.js`: `isDecided()`, `isUnderReview()` and `reopenForChange()`. After a successful change
  of UNT results, faculty or program while the status is Eligibility review or Awaiting final decision, the status
  goes back to the one derived from the data (e.g. Program selected), a status-history row
  "Taken back from review by the applicant to change the faculty" is written and the applicant gets the
  notification "Submit your application again". Officers no longer see it in their review queue.
* `backend/routes/applications.js`: the 409 lock now applies only after a decision. Responses carry `reopened`.
* `backend/routes/documents.js`: uploads are allowed until the decision; deleting a file is still only possible
  before submission (replace it instead).

## Profile photo (server)

* `GET/PUT/DELETE /api/profile/avatar`, signed-in user only, own photo only. JPG or PNG checked by file content,
  2 MB max. Stored as `data/uploads/avatars/<user>-<uuid>.jpg|png` (private folder, `UPLOAD_DIR` respected), the
  old file is deleted on replace. The browser loads it with the token and shows it as a blob URL.
* Migration `010_user_avatar`: `users.avatar_file`, `users.avatar_updated_at` (both empty by default).

## Fit without scrolling (measured)

`.workspace-scroll` scrollHeight ≤ clientHeight:

* Overview, Documents, UNT, Faculty, Eligibility, Submit & track, Deadlines, Notifications: fit at 1280 × 720,
  1366 × 680, 1440 × 820, 1536 × 760 and 1920 × 960.
* Profile: fits at 1280 × 720, 1366 × 680 and 1440 × 820.
* Choose a program still scrolls (a long list; not part of this request). Phones scroll as usual.

## Verification

* Backend: `npm test`: **40/40 pass**. New: "a submitted application can be changed until the decision; the change
  takes it back from review" and "profile photo is private: owner uploads, views and removes it; only images are
  accepted". Two older tests were updated to the new rule (changes during review are allowed; after the decision
  they are refused). The clean-install test expects 10 migrations.
* Browser (Playwright, Chromium), full run on a fresh database: **155/155 checks pass**, including the eligibility
  word (Paid / Below threshold for 40 / Not eligible for Economics), no removed texts, the theme button saved and
  restored after reload, no Preferences in the menu, profile fits. The two console 400s are deliberate negative
  tests (spoofed PDF, invalid setting).
* Round 9 checks: **29/29 pass**: profile fits at 3 sizes; photo upload shows on the profile and in the header and
  survives a reload; theme toggle dark → saved → reload → light; the eligibility word and calculator; step colours
  on Program and Faculty; a submitted applicant changes faculty → confirmation → back from review → Faculty
  orange, Program grey → chooses a program → submits again; deadline dots only green / orange / grey.
* Legacy database (v1 fixture) upgraded through 001–010, then the legacy checks run with no page errors.

## Running on your Mac

Unchanged: copy `backend/.env.example` to `backend/.env`, set `JWT_SECRET` (at least 32 characters, e.g. the output of
`openssl rand -hex 32`), then `npm install` and `npm start` in `backend`. Keep your own `backend/data` folder
(university.db and uploads) when you replace the code; migration 010 runs once on start after a backup.
