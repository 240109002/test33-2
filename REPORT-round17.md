# Round 17 report: requirements check against the backlog, sign-in security, grant registry, officer tiles, "What if?", new landing page

Built on round 16. Every user story in `Smart_University_Enrollment_Platform_18.xlsx` was checked against the running
site; the gaps below were closed. One new migration (`021_lockout_and_grant_registry`) only **adds** columns and a
table; users, applications, documents and files are kept (a backup is written before it runs). No new packages.
`npm test`: **79/79 pass** (5 new tests in `tests/us1-us2.test.js`).

## 1. User story 1 – Register only with a grant record
- New table `grant_registry` (IIN, name, funding). Registration with an IIN that is not listed is refused with the
  message from US1QATest: *"We could not find your grant record. Please contact the Admission Office."*
- Admin → **Grant records** (new menu item): search, add a record, **Import list** (paste rows from Excel:
  `IIN; Last name; First name`, commas/tabs also work; duplicates are skipped, invalid lines are reported), delete,
  and a "Registered / Not registered yet" column.
- Admin → Settings → "Registration only with a grant record" switches the check on/off (on by default).
- The three existing applicants were copied into the registry automatically.

## 2. User story 2 – Login security
- **Account lockout:** 5 wrong passwords in a row → locked for 15 minutes (US2 test script "Login is rejected after
  repeated incorrect password attempts"). Attempts 4 and 5 warn how many tries are left. A password reset or
  Admin → Users → **Unlock** clears the lock; Users shows a "Locked" state.
- **30-minute inactivity timeout** (US2 maintenance task): the server ends a session unused for 30 minutes
  (`SESSION_IDLE_MINUTES`), and the browser shows "Are you still there?" two minutes before, then signs out and
  explains why on the login page.

## 3. User story 4 (Deadline tracker)
- A deadline 5 days or less away is now highlighted **in red** with a "5 days left" tag and red countdown (US5QATest).

## 4. User story 10 – Officer application list
- Eight clickable **status tiles** (All, Docs to review, UNT to verify, Under review, Awaiting decision, Corrections,
  Accepted, Enrolled). A click filters the list; the active tile is highlighted.
- Documents column shows **"5/5 approved"** plus "to review" / "returned" hints (it used to show "—").
- Fixed the status filter text being cut off ("All statuses (3").

## 5. User story 13 – Try another score or program
- Faculty & program → **What if?** opens a calculator: type a score (or use the slider) and pick any program. It
  shows Grant / Paid / Below / Not eligible, a scale with the thresholds and one plain sentence. Nothing is saved
  (uses the read-only `GET /api/eligibility/check`).

## 6. UI / UX
- **New landing page** (index.html): hero with a short explanation, numbers strip, "Five steps from grant to
  enrollment", six portal features, **key dates** (live from the database, next one highlighted), faculties with
  their programs, the most-read FAQ, call to action and a full footer with contacts. Smooth scrolling from the menu.
- **Correction banner** replaced by a compact one-line strip. When everything is fixed it turns green:
  "Corrections done — resubmit your application" with a Resubmit button (before, it still said "fix them" after
  all documents were approved).
- Removed the grey "AI check did not run" chip from applicant document cards (the AI check is paused).
- **Phones:** all tables become cards, faculty cards and the Submit bar no longer overflow, 16 px side gutters,
  UNT-subject matrix and help topics scroll sideways inside their box. Checked every page at 390 px.
- Admin → Settings no longer scrolls sideways (hidden switch inputs were outside the page).
- Window titles with a Close button no longer wrap under the title.

## How to demo the new parts
1. Admin → Grant records → Add record (a valid IIN) → register with it on /login.html#register. Try an unlisted IIN
   to see the US1 error.
2. Log in with a wrong password 5 times → the account locks; Admin → Users → Unlock.
3. Applicant → Faculty & program → **What if?**
4. Officer → Applications → click the tiles.
