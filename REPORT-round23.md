# Round 23 (test25): bigger question bank, random tests, SDU course codes

1. **SDU course codes** (from the owner): A1 → MDE 001, A2 → MDE 002, B1 → MDE 003, B2 → MDE 191 Foreign
   Language 1, B2+/C1 → exempt from Foreign Language 1, starts MDE 194 Foreign Language 2. Results already saved
   show the new codes too.
2. **97 questions in the bank** (was 34): grammar 40 and vocabulary 30 (A1–C1, equal per level), reading 27 on
   9 short texts. All written for this project.
3. **Every test is a random draw of 30**: grammar 12 (2·2·3·3·2 from A1 to C1), vocabulary 9 (1·2·2·2·2), reading
   3 whole texts (one easy, one middle, one hard) with all their questions. Inside each section the questions go
   from easy to hard. The test length stays 30 questions in 30 minutes.
4. **Retake gives new questions.** "Allow retake" no longer deletes the attempt; it marks it cleared. The next
   test prefers questions and texts the applicant has not seen (with this bank, a second test repeats none).
5. Admin → English test shows "97 active in the bank · 30 per test · 30 min".

Database: migration `025_english_bank_and_retake` adds `ept_attempts.cleared_at`, adds the new questions to an
existing bank (matched by text, never twice) and updates saved course codes. `.env` and your database file are
unchanged; the migration runs at the first start.

Tests: 83/83 (new: balanced random draw, whole reading texts, two draws differ, a retake avoids seen questions).
