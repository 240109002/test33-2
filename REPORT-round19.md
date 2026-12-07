# Round 19 (test21)

1. **Faculty pictures.** Each faculty now has a picture (`faculties.image`, migration `023_faculty_image`). The four SDU
   faculties keep the emblems they already showed. Admin → Faculties shows the picture on every card, and Add/Edit
   faculty has a **Picture** field (upload, replace, remove; JPG, PNG or WEBP up to 2 MB, checked by file signature).
   Uploaded pictures are stored in `backend/data/uploads/faculties/` and served at `/api/faculty-images/<name>`. The
   applicant Faculty & program page and the program window use the same picture, so a new faculty gets its own
   picture instead of a code.
2. **Red asterisks.** Required-field marks were painted in the text colour inside windows (`.modal .field span`);
   they are red everywhere now.
3. **Password resets badge.** The number counts accounts that still wait for the administrator: an open request
   (waiting, email failed, code locked) for an existing account, each account once. Requests for a login that matches
   no account show "No account" and are not counted (that was the old "5"). The badge refreshes on every admin page
   and after any action. New **Close** button closes a request without a link (e.g. helped in person).
4. **UI polish** following the design guidance the user pointed to (taste-skill, emilkowalski/skills, impeccable):
   short ease-out entrance for windows, press feedback on buttons, soft shadows instead of hard borders on admin
   cards, long faculty names clamp to two lines, all motion off with "reduce motion".

Tests: 79/79 (`npm test`), including `round19.test.js` (picture upload, wrong file type, public serving, removal;
badge counting and Close).
