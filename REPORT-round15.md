# Round 15 report: Help & FAQ page, more FAQ answers, email for every notification, officer application page

Built on round 14 (`REPORT-round14.md`). One new migration (`017_more_faq`) only adds FAQ rows; users,
applications, documents and files are kept. Copy your `.env` and `data` folder as usual; no new packages.

## 1. Help & FAQ page
- **No assistant.** The "Admissions assistant" panel is gone (an AI assistant can take its place later).
- **The page does not scroll on a computer.** The page fills the window: topics on the left, answers on the right.
  Only the list of answers scrolls inside its panel. Checked at 1280×720, 1440×900 and 1920×1080. On a phone the
  page scrolls as usual.
- Removed the line "Search the FAQ or ask the FAQ-based assistant." and the second "Help & FAQ" title (the top
  bar already shows it).
- **English only.** The search box says "Search questions" (no "пароль…").
- Topics with counts: All questions, Documents, UNT, Application, Notifications, Account, Deadlines, Programs,
  Dormitory.
- Results appear while typing, the best answer first and already open, the matching words highlighted. Small typos
  ("dedline") and word forms ("receiving" → "receive") are understood.
- Nothing found → "No answer found for …". The search is recorded for the admin (Admin → FAQ → Searches with no
  answer). If the admin entered the admissions office email and phone in Settings, they are shown there and in a
  line under the answers ("Still have a question? Contact the admissions office").
- "Was this helpful? Yes / No", "Popular" questions and the `/` key work as before.
- The public Help page (`help.html`) has the same panel.

## 2. More FAQ answers
16 new questions (31 in total), all about how the platform works. No SDU rules, fees, quotas or dates were invented:
- Application: how to apply, when you can submit, what the application statuses mean, changing UNT or program after
  submitting.
- UNT: how to enter results, what to do when the office asks you to check them.
- Programs: choosing a faculty and program, whether the eligibility check is an official decision.
- Documents: which documents to upload, who can see them.
- Notifications: what to check when emails do not arrive.
- Account: changing password or photo, dark mode.
- Deadlines: whether the dates are final, marking a deadline as done.
- Dormitory: how to apply.

Admins can edit or hide any of them in Admin → FAQ.

## 3. Receive Notifications by email
Before, only some notifications were emailed (for example "Document uploaded" or "Account created" were not).
Now **every notification an applicant gets is also sent by email**. The email types and what they include:

| Type | Notifications |
| --- | --- |
| Deadline reminders | a few days before, 1 day before and on the day |
| Documents | uploaded, approved (also by the AI check), needs correction, rejected, all documents in |
| Application | UNT results saved / verified / need review, program chosen or cleared, submitted, every status change, dormitory |
| Announcements | messages from the admissions office |
| Account (new) | account created, email address changed |

- Each type has its own switch: Notifications → **Email notifications**. All are on by default.
- Every email is sent once. If the mail server is down, it is retried hourly, up to 3 times within a day.
- Each email has the title, the message, an "Open SDU Smart Enrollment" button and a link to turn the emails off.
- It uses the SMTP settings in `.env` (your Mailjet settings). If an email does not arrive, check the spam folder
  and that the sender address is confirmed in Mailjet.

## 4. Officer: application page
- **One review step.** "Eligibility review" and "Awaiting final decision" were two steps that did the same thing.
  Now a submitted application is **Under review**, and from there the officer chooses: **Accept**, **Reject**
  (reason required) or **Return to applicant for correction**.
- **No decision before the checks.** Accept (and later Mark enrollment completed) is possible only when all required
  documents are approved and the UNT results are verified. Until then the button is greyed out and says what is
  missing ("Approve all required documents (3 of 5 approved).", "Verify the UNT results.").
- **A correction sends the application back.** If, during the review, the officer asks to correct a document or
  the UNT results (or rejects a document), the application goes back to the applicant ("Correction required").
  The applicant fixes it and submits again; no decision can be made in between. The applicant gets one
  notification and one email about it.
- **Accept vs Mark enrollment completed.** Accept is the admission decision (the applicant is offered a place).
  Mark enrollment completed is the last step afterwards, when the applicant is actually enrolled.
- Removed from the page: Status history, Document review log, the AI badges and AI notes, the "Progress" card
  (the new Decision card shows "Documents approved 5 of 5" and "UNT results verified" instead), the "Other"
  funding option, and the text "The applicant sees this comment in their status history.". The history is still
  saved in the database and the audit log.
- **The page does not scroll on a computer** (1100 px wide and up): the documents and UNT column and the decision
  column each scroll by themselves. Checked at 1280×720 and 1440×900.
- Tiles on the Applications page: Under review, Accepted (and "Awaiting final decision" only while older
  applications are still in that status).
- An administrator can reopen an accepted or rejected application (it goes back to Under review, reason required).

## 5. AI document check paused
- The AI check no longer runs, even with a key in `.env`. The instant checks (damaged file, too small, password,
  duplicate) still work. To turn the AI back on later, add `AI_DOC_CHECK=on` to `backend/.env`.

## 6. Officer: Applications and Document queue
- **The pages do not scroll on a computer** (1100 px wide and up). The filters are in one row, and only the table
  scrolls inside its panel. The table header stays visible. The page number buttons are always at the bottom.
  Checked at 1280×720, 1440×900 and 1920×1080. On a phone the page scrolls as usual.
- The second "Applications" / "Document queue" title is hidden, because the top bar already shows it.
- **Administration is removed from the officer menu.** For an officer account it only sent you back to
  Applications. Administrators still open their own Administration pages after login, as before.

## 7. Officer changes their mind after Reject or Request correction
- Before: if the officer rejected a document (or asked for a correction) and then approved it again, the
  application stayed in "Correction required". The decision buttons did not come back and the applicant kept
  seeing the red "asked for corrections" banner, although everything was approved.
- Now: when the officer approves the document again (or verifies the UNT results again) and nothing else needs
  fixing, the correction request is withdrawn automatically. The application is back in **Under review**, the
  officer can Accept or Reject, the banner disappears for the applicant, and the applicant gets a notification and
  an email: "The admissions office withdrew its correction request…".
- While the application is returned, the Decision card also has **Withdraw the correction request**. It is greyed
  out (with the reason) while a document is still rejected or marked for correction. It also releases
  applications that got stuck before this fix.
- An application the applicant has not submitted yet is never pushed into review by an approval.

## Database
- `017_more_faq`: 16 FAQ rows, inserted only if a question with the same text is not already there.
- `018_single_review_step`: updates the FAQ answer about application statuses, only if nobody edited it.
- Existing applications keep their status. Any in "Awaiting final decision" can still be accepted, rejected or returned.
- Nothing is deleted or reset; a backup copy is made before the migration as before.

## Verified (actually run)
| Check | Result |
| --- | --- |
| `npm test` (API tests; new: an officer can approve a rejected document again and the application returns to review, Accept blocked until documents approved and UNT verified, a correction during the review returns the application, no "Other" funding, AI check paused) | 69 / 69 passed |
| Officer browser checks (`r15o`): no Status history / Document review log / AI badges, Accept greyed out with the reason, correction returns the application, applicant resubmits, Accept, Mark enrollment completed, no page scroll at 1280×720 and 1440×900 | 27 / 27 passed |
| Applications and Document queue (`r15c`): no page scroll at 1280×720 / 1440×900 / 1920×1080, table scrolls with a fixed header, search and Open & review work, no Administration link, phone scrolls | 13 / 13 passed |
| Approving a rejected document again (`r15d`): Correction required → approve → Under review with Accept, applicant banner gone, stuck application released | 12 / 12 passed |
| Help & FAQ browser checks (`r15`) | 31 / 31 passed |
| Earlier browser suites: main flow, rounds 10, 12, 13, 14, animations, old v1 database | all passed (main flow, 42, 23, 27, 39, 19; old database opens with no page errors) |

Emails were checked with a local test mail server, not with Mailjet. Earlier test scripts were updated where the behaviour changed on purpose: the assistant is gone, more email types,
the AI check is off by default (the AI tests turn it on with `AI_DOC_CHECK=on`), and the officer page has no AI
badges and accepts only after the checks.

Screenshots: `screenshots-round15/` (officer page: `officer-*.png`).
