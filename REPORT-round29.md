# Round 29 (test31): Deadlines without Status, "Was this helpful?" in the AI Assistant

Built on the owner's own test29 copy, so their manual edits stay:

- Admin: the "UNT subjects" page is removed (menu item and page).
- Admin → Programs: the rule-status and "verified" tags are gone; the rules form has no source URL field
  (the program's official link is used instead).
- Combination notes are left empty instead of "Listed on the official SDU admissions page".
- The English placement test stays removed (round 28). The database is the original one.

Changes in this round:

- Admin → Deadlines: the Status field and column are removed. The server works the status out by itself:
  a due date means confirmed, only an estimated period means estimated, neither means TBA. The table shows
  Date, Title, Group, Year.
- AI Assistant (applicant Help & FAQ): every answer taken from the FAQ shows "Was this helpful? Yes / No".
  A vote calls `POST /api/faq/:id/vote` and adds to the Helpful column on Admin → FAQ. After voting the row
  says "Thanks for your feedback." and the browser remembers it, so the same answer is not voted twice.

Tests: 79/79 (new: FAQ vote counts, derived deadline status).
