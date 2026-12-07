# Round 24 (test26): level decided level by level

The English level is no longer read from the overall percent. Every question has a level (A1–C1). A level is
passed when at least 60% of its questions in the test are right; the result is the highest level passed with
every lower level passed too. Nothing passed gives A1. Example: A1 5/5, A2 5/5, B1 8/8, B2 2/5, C1 0/7 gives B1
(MDE 003), although the overall score is 67%, which the old rule would have counted as B2.

- `backend/lib/english-bank.js`: `PASS_SHARE = 0.6`, `levelFromLevels()`.
- `backend/lib/english-test.js`: grading counts right answers per level and stores them with the attempt; the
  result has `levels` and `pass_percent`.
- Applicant: the intro explains the rule; the result card shows a chip per level (green = passed).
- Officer: the English card shows "By level: A1 5/5 · A2 5/5 · …".
- Results saved before this round keep their level.

Tests: 83/83 (new cases: a gap at B1 stops at A2 even with B2/C1 right; A1 not passed gives A1).
