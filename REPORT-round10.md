# SDU Smart Enrollment: round 10 report

Built on round 9 (`REPORT-round9.md`). SQLite and better-sqlite3 are kept; nothing is deleted or reset. Three new
migrations only add data or empty columns: `011_journalism_subject_pair`, `012_document_ai_check` (and 010 from
round 9). Two new dependencies: `nodemailer` (email) and `@anthropic-ai/sdk` (AI check).

## What changed

| Request | Done |
|---|---|
| Gap between the logo and "Back to My application" on the profile page | The brand text "SDU Smart Enrollment" was there but invisible (a collapsed-sidebar rule made it transparent). It is visible now, with a thin divider before the back link. |
| "Too many login attempts … 15 minutes" → 1 minute | Login allows 10 attempts per minute per address; the message is "Too many login attempts. Please try again in 1 minute." and `Retry-After` shows the seconds that are really left. Password reset has its own limit now. |
| Choose → programs in front, faculties behind; remove the Program page; rename | The page is **Faculty & program**. Choose opens that faculty's programs in a window over the faculty cards (search, "Show the ones you can't choose" with the reason, programs you can choose first; closes with ×, Esc or a click outside). Choosing a program saves faculty and program together and closes the window; your choice is shown next to the title with Eligibility and Remove. The Program page and menu item are gone, old `#/program` links open the new page, and the step tracker has one "Faculty & program" step (6 steps). |
| Reset the password by email, for real | "Forgot password?" emails a 6-digit one-time code to the address the account was registered with (nodemailer over SMTP, settings in `backend/.env`). The applicant types the code on the same page and chooses the new password there, so nothing in the email points to `localhost`. The code is valid 15 minutes, works once, is stored only as a salted hash, locks after 5 wrong tries, a new request replaces the old code, at most one email per account per minute, and the answer is the same for unknown accounts. The new password signs the account out everywhere. Without SMTP nothing pretends to be sent: the page says email is not configured and the admin can still create a link. `npm run mail:test -- you@example.com` checks the SMTP settings. |
| Confirmation on Save changes | Save changes shows what will change (old → new) and asks "Save these changes?"; Cancel saves nothing. If nothing changed: "Nothing to save". When the email changes it says reset codes will go to the new address. |
| Use the SDU photos | The main building (second photo) is the cover behind the profile picture; its logo and letters stay visible. The history wall with the big SDU letters (first photo) is the left half of the Forgot / Reset password page. |
| Changing subjects resets the faculty (grey in the tracker) | Saving new profile subjects clears faculty and program, after a warning, with a notification "Choose your faculty and program again". You stay on the UNT page and the Faculty & program step is grey. A new score with the same subjects keeps the choice. |
| Multimedia and AI Journalism for one combination only | It now accepts only **Kazakh Language + Kazakh Literature** (the recommended option on the card in the thread; it can be changed in Admin → Programs). The creative exam stays as an extra requirement. |
| AI Automatic Document Validation | See below. |

## AI document check

* `backend/lib/doc-ai.js`, official Anthropic SDK, model `claude-opus-5-5` (change with `AI_MODEL`), structured JSON
  answer, low effort for speed. Each upload of Identity document, UNT certificate, School completion certificate,
  Photograph 3×4 and Medical certificate (form 075/у) is sent as an image or PDF with the question "is this that document?".
  The prompt tells the model to treat the file as data and not to repeat personal data.
* If the answer is "no" (or "unreadable"), the file is **not saved** yet: the applicant sees "This file does not
  look like a medical certificate", what it looks like and why, and chooses **Choose another file** or **Upload
  anyway**. "Upload anyway" saves it with the warning, without paying for a second check.
* Officers see the result in the document queue, on the application page and in the review window ("Advice only:
  please check the file yourself"). Applicants see a small badge on each document card.
* A low-confidence "no" is saved as "AI: not sure"; an API failure saves the file as "AI check did not run";
  without `ANTHROPIC_API_KEY` nothing is sent and the status is "AI check off". There is never a fake pass.
* If Claude declines a file, the API retries it on Anthropic's recommended fallback model (`fallbacks: "default"`;
  `AI_FALLBACKS=off` disables it).
* Privacy: with a key set, applicants' files are sent to Anthropic. The documents page says files are checked by AI
  (Anthropic Claude).

* The description of each document follows the 13 sample documents you sent: Kazakhstan ID card (front: header, emblem,
  ИИН; back: chip, MRZ `IDKAZ…`), Kazakhstan medical certificate 075/у only (form 073 sports certificates, 086/у and other papers are flagged as the wrong document), UNT results from the National Testing Center
  (UTO logo, five subjects, total out of 140, a crop of the table counts) and the attestat. A blank form or a file marked
  "Образец" / "sample" still counts as the right type, but the AI says so in its note so the officer can check it.

What I could not do here: there is no Anthropic API key in this environment, so the check was tested with a local
stand-in for the API (same request and answer format), not with the real model. To see real answers, put your
key in `backend/.env` and upload real documents. 

## Verification

* Backend: `npm test`: **49/49 pass**. New: email reset end to end with a local SMTP server (6-digit code, no link,
  salted hash only, single use, locked after 5 wrong tries, old password stops working, same answer for unknown accounts, no flooding, replaced and
  expired codes refused); AI check with a local API stand-in (pass, wrong document held back → upload anyway with
  no second call, PDF sent as a document, "not sure", API failure, key removed → off); subjects change clears faculty
  and program; journalism only for the Kazakh pair. The clean install expects 13 migrations.
* Browser (Playwright, Chromium), full run on a fresh database: **156/156 checks pass** (updated for the program
  window).
* Round 10 checks: **42/42 pass**: header text visible and close to the back link; profile cover photo; profile
  fits at 1440 × 820, 1366 × 680 and 1280 × 720; Save with no change, change listed in the confirmation, Cancel saves
  nothing, Confirm saves; one Faculty & program step and menu item; program window stays over the faculties,
  search, click outside closes, choosing closes it and shows the choice; Faculty & program turns green; subject
  change warning, step grey, faculty and program cleared on the server; journalism only for the Kazakh pair; AI warning
  window → upload anyway → badge, no second call, officer queue and review show the warning; forgot password →
  "Check your email" → the email with the code arrives at the registered address (no localhost link) → wrong code
  refused → right code → new password → login works → the code works once; 11th wrong login → 429 "… in 1 minute".
* Fit without scrolling (`.workspace-scroll`), measured at 1280 × 720, 1366 × 680, 1440 × 820, 1536 × 760 and
  1920 × 960: Overview, Documents, UNT, Faculty & program (also with a program chosen), Eligibility, Submit & track,
  Deadlines and Notifications all fit.
* Legacy database (v1 fixture) upgraded through 001–013; the legacy checks pass with no page errors (the name
  confirmation now goes through the new Save confirmation).

## Running on your Mac

1. Replace the code but keep your own `backend/data` folder (university.db and uploads). Migrations 011, 012 and 013 run
   once on start, after an automatic backup.
2. `cd backend && npm install` (adds nodemailer and the Anthropic SDK).
3. Email (Gmail): turn on 2-Step Verification, create an App password at https://myaccount.google.com/apppasswords,
   then in `backend/.env`:
   ```
   SMTP_HOST=smtp.gmail.com
   SMTP_PORT=465
   SMTP_SECURE=true
   SMTP_USER=you@gmail.com
   SMTP_PASS=the 16-letter app password
   MAIL_FROM=SDU Smart Enrollment <you@gmail.com>
   APP_URL=http://localhost:4000
   ```
   Check with `npm run mail:test -- you@gmail.com`. The server prints "Email: SMTP smtp.gmail.com:465 …" on start.
4. AI check (optional): `ANTHROPIC_API_KEY=sk-ant-…` in `backend/.env` (key from https://console.anthropic.com/).
   Each checked upload is a paid API call.
5. `npm start`.
