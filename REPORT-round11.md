# SDU Smart Enrollment: round 11 report

Built on round 10 (`REPORT-round10.md`, which also covers the later reset-by-code and medical 075/у changes).
No database or API changes in this round: the database, uploads and `.env` stay as they are.

## What changed

| Request | Done |
|---|---|
| SDU photo as a soft, see-through page background on the profile | The building photo is no longer a banner in the card. It fills the whole profile page behind the cards: see-through (34 % in the light theme, darker in the dark theme), slightly blurred, faded towards the bottom so text stays readable. The cards are frosted glass (semi-transparent with blur), so the photo shows through them softly. Works on phones too. |
| Remove "1 Enter your IIN or email … 3 Choose a new password" | The three numbered steps are gone from the Forgot password page; the title stays. |
| Bring the site to life with Anime.js | Anime.js v4.5.0 (MIT) is served from the site itself (`frontend/js/vendor/`), so it works offline and with the strict security policy. `frontend/js/motion.js` adds: home page logo, title and buttons that rise in one after another, with a slow zoom of the photo; sign-in, registration and password-reset cards that slide in, and each reset step (code, new password, done) with a "pop" of its icon; dashboard pages whose cards appear one by one after each navigation, progress bars that fill from zero, and a step tracker that builds up once; windows (confirmations, the program window with its cards) that scale in softly; notifications that slide in from the right. |

How the animations are kept safe:

* They are only visual: the content is already in the page, animations end in the normal look and remove their
  inline styles, and no button or save waits for one.
* Re-renders caused by your own actions (saving, filtering, searching) do not animate, only opening a page does.
* With "Reduce motion" turned on in macOS / Windows / phone settings nothing moves.
* If the Anime.js file does not load, every page still works without animations.

## Verification

* Backend: `npm test` 49/49 pass (no backend changes this round).
* Browser (Playwright, Chromium): full run 156/156; round 10 checks 42/42 (the profile check now looks for the
  page background); legacy v1 database checks pass with no page errors.
* New round 11 checks, 19/19: Anime.js loads from the site; the home title is mid-animation at 250 ms and no inline
  styles are left afterwards; Forgot password has no numbered steps; dashboard pages animate after navigation and
  every card ends fully visible; the program window scales in and is cleaned up; profile photo is a page background
  (not a card banner) with frosted cards, fits at 1366 × 680 and 1280 × 720, no sideways scroll on a phone;
  reduce-motion stops all animations; with Anime.js blocked the pages still work; no page errors.
* Fit without scrolling re-measured with the animations at 1280 × 720, 1366 × 680, 1440 × 820, 1536 × 760 and
  1920 × 960 for Overview, Documents, UNT, Faculty & program, Eligibility, Submit & track, Deadlines and
  Notifications: all fit.

## Running on your Mac

Replace the code, keep your `backend/data` folder and `backend/.env`, then in `backend`: `npm install` (only needed in a
new folder) and `npm start`. No new packages and no migrations this round.
