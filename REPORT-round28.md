# Round 28 (test30): English placement test removed

At the owner's request the English placement test is removed completely:

- Applicant: the "English test" menu item and page.
- Admin: the "English test" page (questions and results).
- Officer: the English column in the applications list and the English level card.
- Backend: `/api/me/english/*` and `/api/admin/english/*`; `lib/english-bank.js`, `lib/english-test.js` and
  `tests/english-test.test.js` are deleted.
- Database: migration `026_remove_english_test` drops `ept_questions` and `ept_attempts` and deletes the
  notifications that linked to the test page. The automatic backup is made before it runs
  (`backend/data/backups/university-before-026_remove_english_test-….db`). Migrations 024 and 025 stay in the
  list (append-only) but do nothing on a new database.

Tests: 77/77.
