# Round 22 (test24): English placement test

User story: *As an applicant, I want to take an online English placement test before enrollment, so that I know
my level and which English course I will start with.*

1. **Applicant: Dashboard → English test.** An intro card (30 minutes, 34 questions, 3 sections) and the table of
   levels and starting courses. **Start the test** opens one question per screen with a timer, a progress bar and a
   question map (grammar, vocabulary, reading; answered questions are filled). Reading questions show the text
   next to the question. Each answer is saved at once; keys A–D / 1–4 choose, ←/→ move. The test finishes by
   itself when the time runs out. The result card shows the level, the starting course, the score and the score
   per section; the applicant also gets a notification.
2. **Level → SDU course.** Percent correct: below 25 → A1 → MDE 107; 25–44 → A2 → MDE 109; 45–64 → B1 →
   MDE 103 (EAP B1); 65–84 → B2 → MDE 104 (EAP B2); 85 and above → B2+/C1 → exempt from Foreign Language 1,
   starts with MDE 106.
3. **Fair and safe.** The browser never receives the correct answers. Grading and the time limit are checked on
   the server (answers after the time are refused; answers given in time still count). One attempt per
   applicant; closing the page does not stop the clock and the test resumes where it was.
4. **Admin → English test.** *Questions*: search, filter by section and level, add / edit / deactivate / delete
   (section, level, passage for reading, question, 2–4 options, correct option). *Results*: every applicant's
   level, course, score and per-section score, a count per level, and **Allow retake** (removes the result and
   notifies the applicant).
5. **Officer.** The applications list has an *English* column; the application page has an *English level* card
   (course, score, sections, date).
6. **Question bank.** 34 original questions written for this project (`backend/lib/english-bank.js`): 14 grammar,
   10 vocabulary, 10 reading on 4 short texts, levels A1–C1. Not copied from any published test.

Database: migration `024_english_placement` adds `ept_questions` and `ept_attempts` and seeds the bank. Your
existing database and `.env` are unchanged; the migration runs at the first start.

Tests: 82/82 (new `english-test.test.js`: level mapping, hidden answers, grading, resume, one attempt, server time
limit, officer and admin views, retake, question validation and roles).
