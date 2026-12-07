# Round 31 (test33): cleaner applicant pages, compact admin forms with quality checks

Applicant
- Faculty & program: the cards show only the picture, name, program count and the button (no description, no
  program list). The bar says "Status" instead of the application number.
- Notifications: a search box (title and text, e.g. "deadline", "dormitory").
- AI Assistant: an answer about a page ends with a button that opens it (e.g. "Open Faculty & program →").

Admin
- Faculties: a bar of faculty tabs; the details appear only after a tab is clicked.
- All form windows are smaller and do not scroll (Faculties, Programs, Rules, Document checklist, Deadlines,
  FAQ, Announcements). Text fields with a limit show a live counter ("88/1000") under the field.
- Quality checks (in the form while typing and again on the server):
  - Faculty code: 2–10 English letters (digits cannot be typed); name: English letters only; description ≤ 1000.
  - Program code: letters and digits mixed (e.g. 6B04101); name: English words; duration is a choice (2–6 years);
    study formats are pills; UNT combinations are a compact "Choose…" list with search.
  - Program form: Languages, Extra documents and Internal notes removed (saved values are kept).
  - Rules form: tuition, currency, tuition year, extra requirements, source notes, the old minimum and the
    published combination text removed (saved values are kept); three columns, no scroll.
  - Document checklist: formats are pills, instructions ≤ 500; every requirement has Delete. If applicants
    uploaded files for it, the warning says how many, and they are deleted with it.
  - Deadlines: search; English title ≤ 100; description ≤ 500; the source link field is removed.
  - FAQ: question ≤ 150, answer ≤ 1000, category ≤ 40, English only.
  - Settings: "Address for originals" ≤ 300 with a counter.
- Search on Announcements, Password resets and Audit log (filters the list at once, no reload).
- Programs search: the cursor stays at the end of the text while typing.

Tests: 86/86 (new: tests/round31.test.js).
