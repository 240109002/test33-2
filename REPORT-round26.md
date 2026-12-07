# Round 26 (test28): Statistics dashboard

Admin → Statistics is now a one-screen dashboard with charts (no page scroll on a computer):

- **Key numbers**: applicants, submitted applications, accepted, documents to review, English tests taken.
- **Growth**: running totals of applicants and submitted applications from the first registration to today
  (per day; per week when the period is longer than 45 days). Hover shows the day, totals and what was new.
- **Admission funnel**: registered → uploaded documents → entered UNT → chose a program → submitted → accepted,
  with the share of registered applicants.
- **UNT total scores**: how many applicants are in each score range, with the average.
- **Applications by faculty** and the two most chosen programs. Faculties without programs (such as a test
  faculty) are left out.
- **English levels** (A1 … B2+) and **documents** by review state.

Every bar and column has a tooltip; colors were checked for colour-blind safety in light and dark mode.
`GET /api/admin/stats` returns the new fields `activity`, `funnel`, `untBins`, `untAvg`, `english`,
`englishInProgress`, `submittedEver`. Tests: 84/84.
