# Round 18 (test20): cleanup after round 17

Based on test19. Everything from round 17 stays (account lockout, 30-minute idle timeout, deadline highlight,
officer tiles, the What if? calculator, phone layouts) except the items below.

1. **Grant records removed completely.** No admin menu item or page, no `/api/admin/grants` routes, no IIN check at
   registration ("We could not find your grant record…"), no Settings switch. Migration 021 is unchanged
   (migrations are append-only); the new migration `022_remove_grant_registry` drops the `grant_registry` table and
   the `settings.require_grant_record` column. A backup of the database is written before it runs, as usual.
2. **Landing page** (`index.html`) restored to the test18 version.
3. **What if?** calculator: the line "Compared with your profile subjects … preliminary check …" removed.
4. **Admission rules** window: the intro text ("Enter only values published by SDU…, Latest published value…") removed.
5. **UNT subjects**: the side panel always shows a combination (the one with the most programs until you click
   another cell), so the empty "Pick a cell to see a combination." text is gone.
6. **Faculties** (admin): instead of a 4-row table with an empty half page, a 2×2 grid of faculty cards that fills
   the window. Each card: code, name, status, Edit, "Programs →" (opens Programs & rules filtered to the faculty),
   numbers (programs, accepting, applications) and the list of the faculty's programs with their applications.

Tests: 77/77 (`npm test`). The three US1 grant-registry tests were replaced by one test that checks registration
works without a grant list and the registry API is gone; the lockout and idle-session tests stay.
