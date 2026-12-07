# Sprint 6 report: always-open menu, cleaner pages, Grant / Paid in the program window, AI Assistant in Help & FAQ

Built on round 15. One new migration (`019_sprint6_faq`) only adds and updates FAQ rows; users, applications,
documents and files are kept. The database, uploads and `backend/.env` (JWT secret, SMTP, AI keys) are the same as
in test8. No new packages.

## 1. Menu and spacing (all portals)
- The left menu is always open with icons and labels; it no longer slides open on hover.
- Content starts right after the menu (smaller side padding, wider content up to 1360 px).

## 2. No duplicate page titles
- The big title under the progress bar is gone on Documents, UNT results, Faculty & program, Submit & track,
  Deadlines, Notifications, Dormitory and Help & FAQ. The title in the top bar stays. Buttons such as
  "Add all to my calendar" or "Mark all as read" stay on the right.

## 3. Eligibility page removed
- The page, its menu item and step "5. Eligibility" are gone: the progress bar has 5 steps
  (Registration, Documents, UNT results, Faculty & program, Tracking).
- "Check another score or program" is removed completely.
- Old links (`#/assessment`, notifications) open Faculty & program. The assistant's eligibility answer links there too.
- "Your choice" on Faculty & program shows the Grant / Paid badge of the chosen program.

## 4. Program window (Faculty & program)
- Smaller (max 980 px wide, height fits the content) and does not scroll on a computer.
- Removed: "Search by name or code", "Show the ones you can't choose", Thresholds / Study / additional requirements /
  "Official program page" rows.
- Each card: code, name, **Grant / Paid badge** for the applicant's UNT score and the thresholds
  ("Grant from 120 · Paid from 50"; the year is in the tooltip). The header shows the score and subject pair.
- Only programs the applicant can choose are listed (all of them while UNT results are missing).
- The chosen faculty card is softly tinted; while a program is chosen the other faculties are greyed out and cannot be
  opened. "Remove" next to Your choice unlocks them.
- API: `GET /api/programs` now returns `outlook` for every program.

## 5. Help & FAQ with the AI Assistant
- The separate AI Assistant page and menu item are gone (old links open Help & FAQ).
- Left: the assistant chat (suggestions, typing indicator, "See in FAQ" link that opens the matching answer).
  Right: all questions grouped by topic. Removed: Popular, the "31 questions" counter, the search box and topics.
  The page does not scroll; each panel scrolls by itself.
- Smarter answers (Ollama, `ADMISSIONS_AI_*` in `.env`):
  1. The model picks the topic **and** the FAQ questions that fit (works for Russian / Kazakh questions too).
  2. Personal topics (documents, status, next step, UNT, grant/paid, deadline, originals) are answered from the
     applicant's own data on the server, as before.
  3. General questions: the model writes a short, confident answer **only from the matching FAQ answers**, in the
     language of the question, and remembers the last turns for follow-up questions.
  4. Without Ollama the best FAQ answer is shown as before.
- The public help page (`help.html`) keeps its search and topics (no assistant there); Popular and the counter are removed.

## 5b. Personal questions (update)
- Questions about the applicant's own data are recognised by rules first (English, Russian, Kazakh): "my unt score?",
  "what is my name", "am I grant or paid?", "мой балл", "менің ұпайым"… and answered from the application
  (score and subjects, name, program, Grant / Paid with thresholds, documents, status, next step, deadline).
  If no program is chosen yet, "am I grant or paid?" says how many matching programs are at grant and at paid level.
- With a local Ollama the answer is rephrased in the language of the question (only name, score, program, status and
  document counts are sent; never IIN, email or phone, and only to a model on this computer).
- Removed texts: "Answers from your application and the SDU FAQ", "Do not type your IIN…", "AI answer based on the SDU FAQ".

## 5c. Help & FAQ as one chat page (update)
- One full-width card instead of two uneven columns. Empty state: "How can I help you?", four suggestions and eight
  FAQ topic tiles (Application, Documents, UNT, Programs, Deadlines, Notifications, Dormitory, Account).
- A topic opens its questions; a question is answered at once in the chat (from the FAQ, no model needed), with up to
  three related questions as chips. Typed questions go to the AI assistant.
- During a chat the topics are one click away (button left of the question box); "New chat" starts over.
- The page does not scroll on a computer; long lists scroll inside the card. The public help page is unchanged.

## 6. More FAQ answers
56 new questions (87 in total) about the steps, statuses, corrections, documents (sizes, ID both sides, medical form,
photo, college diploma), UNT (max score, profile subjects, verification), Grant / Paid and thresholds, grants,
locked faculties, deadlines and reminders, notifications, account safety, dormitory and the assistant itself.
Five older answers that described removed features were updated (only if the office had not edited them).
No SDU fees, quotas or dates were invented. Admins can edit or hide any of them in Admin → FAQ.

## Tests
`npm test`: all pass (73), including new tests for the assistant's answer step and personal questions.

## 5d. AI assistant answers only SDU admission questions

- Questions about code, homework, maths, weather, jokes and similar topics are declined with a short message in the language of the question (EN/RU/KZ).
- Three layers:
  1. A rule in `routes/applications.js` (`offTopic`) catches them before the model is asked, unless the question also mentions an admission word.
  2. The classify prompt has a new label, `offtopic`.
  3. The answer prompt replies `OFFTOPIC` when the facts do not fit.
- Weak word matches (a score below 1.2) are no longer treated as a FAQ answer.
- New test: "questions that are not about SDU admission are declined" (74/74 tests pass).

## 5e. Submit merged into Faculty & program

- The Submit & track page and its sidebar item are removed. Old links (`#/application`) open Faculty & program.
- Faculty & program now starts with one bar showing:
  - your program, its Grant/Paid outlook and a Remove button;
  - the application number and status;
  - one action: **Submit application**, **Submit · N steps left** (a dropdown that lists what is missing), Submitted with its date, or the decision;
  - a printer button.
- The full summary appears only when printing.
- Stepper step 5 is now "Submit" and is current on Faculty & program once a program is chosen.
- Migration `020_submit_on_faculty_page` updates FAQ answers and old notification links. Migrations: 20.
- Removed: "Score breakdown (optional)" on UNT results, and the hint text under "How can I help you?" in the AI assistant.

## 5f. Administration redesign

- **Menu:** "Review applications" is removed from the admin menu and the user menu. Review stays with the admissions office.
- **Layout:** every admin page fits the window on a computer. Each page has one toolbar row (search and filters on the left, actions on the right) and one panel. Only the table inside the panel scrolls, and its header stays in place.
- **Text:** the second page title and the long descriptions are removed. Yes/No columns are replaced by status dots.
- **Statistics:** eight compact tiles with icons, plus bar lists for applications by status and the most chosen programs.
- **UNT subjects:**
  - The page is a grid of subject 1 × subject 2. A filled cell is a combination, its colour shows verified, unverified or inactive, and its number is how many programs accept it.
  - A click on an empty cell adds a combination.
  - The side panel shows the picked combination (programs, applicants, Edit, Delete) and the list of subjects.
- **Settings:**
  - The settings are on the page itself, with no modal, in four cards: Admission, Admissions office, Dormitory and AI document check.
  - On/off settings are switches.
  - Save and Undo become active only after a change.
- **FAQ:** search and topic filter. Searches with no answer open from an "Unanswered" button.
- **Applicant Submit bar:** the "Bring your original documents to …" line is removed.

## 5g. Admin round 2

- **No scrolling:** tables are split into pages that fit the window, with a pager (1 2 3 … 27). The column widths are fixed before splitting, so rows do not jump. Users and Audit load one large page from the API, using the new `?size=` parameter (up to 500).
- **Statistics:**
  - three full-height cards: all application statuses (also those at 0), applications by faculty with the top programs, and documents with a donut chart;
  - the API now returns `statusLabels`, `byFaculty` and `docsByStatus`.
- **Settings:**
  - the AI document check card is removed;
  - Admission and Dormitory are on the left, with a bar showing how many dormitory places are taken;
  - Admissions office and its contacts are on the right;
  - Save and Undo are at the top.
- **All portals:**
  - dropdowns use one custom arrow;
  - number fields have no spinner arrows, and the mouse wheel or trackpad no longer changes their value.
- **Applicant:** when no program accepts the saved subject pair, Faculty & program now says so and links to UNT results.
