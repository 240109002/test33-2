# SDU Smart Enrollment: round 8 report

Built on round 7 (the per-request log in the server terminal, see `README.md` → `LOG_REQUESTS`) and round 6
(`REPORT-round6.md`). SQLite and better-sqlite3 are kept; nothing is deleted or reset.

## What changed

| Request | Done |
|---|---|
| Use the SDU logos and the 4 faculty photos | The faculty badges were cut out as clean circles (`frontend/img/faculty-bs|ens|eh|lss.png`) and placed on the Choose a faculty cards. The SDU emblem (transparent, `img/sdu-emblem.png`) is the brand mark in the sidebar, on the home and login pages and in the browser tab (`favicon.png`, `apple-touch-icon.png`). The full SDU 1996 University logo (`img/sdu-logo.png`) is on the home hero and the login page. |
| Remove Status history | Removed from Submit & track. The history is still recorded in `application_status_history` (officers see it). |
| Remove STEP 1, 2, 3 above the page titles | All eyebrows above applicant page titles are removed. |
| UNT texts | Removed: "Enter your Unified National Testing…", "Exactly 9 digits…", "Only accepted combinations are listed.", "Upload the certificate itself…". |
| Choose a faculty text | Removed: "SDU has four faculties. The numbers show…". |
| Deadlines without scrolling | Removed the lead text. One deadline at a time: big date, title, dates, who it is for, description, calendar links, live countdown and Mark as done. **Next →** in the bottom-right corner and **← Previous** bottom-left; the dots, the timeline pins, the ← → keys and a swipe on phones also switch. It opens on the next open deadline. "Add all to my calendar" moved next to the title. |
| Notifications without scrolling | Rows have a fixed height and the page size is calculated from the screen height. In the middle under the list: **← Newer · 1–5 of 16 · More →**. More replaces the list with older notifications, Newer brings back the newer ones. |
| Documents without scrolling | A 3 × 2 grid of tiles (2 columns on narrow screens, 1 on phones). One summary line with a progress bar and "PDF, JPG or PNG · up to 10 MB" replaces the lead text. The native "Choose file / No file chosen" boxes are gone: **Upload / Replace file** opens the file picker and the upload starts as soon as a file is chosen (the progress bar and any error appear inside the tile). |
| Overview: only progress | Next steps, Eligibility, Upcoming deadlines and Documents cards are removed. Left: the greeting with the percentage ring and the progress checklist (9 steps in 3 columns, open steps link to their page). |

Found while doing this and fixed:

* **Cyrillic file names were stored garbled** (`Ð¿Ð°Ñ…` instead of `паспорт.png`, visible in the Documents
  screenshot). The upload now reads names as UTF-8 (`defParamCharset: "utf8"`, `backend/routes/documents.js`) and
  `backend/lib/filenames.js` repairs garbled names. **Migration `009_repair_upload_file_names`** restores the
  names already in the database. Only `documents.file_name` changes; files, statuses and other values stay as
  they are, and a backup is written first as for every migration.

## Fit without scrolling (measured)

`.workspace-scroll` scrollHeight ≤ clientHeight, applicant with 5 documents, 16 notifications and 6 deadlines:

| Screen | Overview | Documents | Faculty | Submit & track | Deadlines | Notifications |
|---|---|---|---|---|---|---|
| 1280 × 720 | fits | fits | fits | fits | fits | fits |
| 1366 × 680 | fits | fits | fits | fits | fits | fits |
| 1440 × 820 | fits | fits | fits | fits | fits | fits |
| 1536 × 760 | fits | fits | fits | fits | fits | fits |
| 1920 × 960 | fits | fits | fits | fits | fits | fits |

On short screens (height ≤ 760 px) spacing is tighter and the lead lines under titles are hidden. Phones scroll as
before. UNT fits at 1440 × 820 (41 px over at 1366 × 680); Program and Eligibility still scroll (long lists, not
part of this request).

## Verification

* Backend: `npm test`: **38/38 pass** (36 earlier + Cyrillic upload name + migration 009). The clean-install test
  now expects 9 migrations.
* Browser (Playwright, Chromium): **151/151 checks pass**, including: the documents tiles upload on file choice,
  a spoofed PDF is rejected with the server message, a Cyrillic file name is shown correctly, Next walks the 6
  deadlines in date order (20 Jul … 25 Aug), Previous/Next disable at the ends, ← → keys, pin click, countdown
  ticks, Mark as done is saved in the database and survives reload, .ics and Google Calendar links, More/Newer
  paging, Status history absent, removed texts absent, 4 faculty emblems loaded, the fit checks above. The two
  console 400s in the log are the deliberate negative tests (fake PDF, settings 99 MB).
* Upgrade of a round 7 database with data: all 26 tables identical before and after, except the 3 repaired file
  names (compared with the migration's own backup). The round 1 legacy fixture still upgrades (001–009) and its
  browser check passes without page errors.
* Dark theme checked on Overview, Documents and Deadlines.

## Not changed

No API, permission or validation was removed. Officer and admin pages only got the new emblem.
