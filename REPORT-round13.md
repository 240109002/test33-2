# Round 13 report: Motion + Anime.js animations, access from other devices

Built on round 12 (`REPORT-round12.md`). No database or API changes: the database, uploads and `.env` stay as they are.

## Animations
Both libraries are stored in the project (`frontend/js/vendor/`, MIT licence files next to them) and are loaded from your own server, not from the internet.

**Motion v14 (motion.dev)**
- Blocks below the screen (FAQ, program catalog, document cards on a phone, notifications) fade and slide in when you scroll to them. Blocks the page jumps past (an anchor link, a restored scroll position) are shown at once.
- On long pages a thin blue-orange line at the very top shows how far the page is scrolled. Pages that fit the screen do not show it.
- Buttons sink a little when pressed and spring back.

**Anime.js (new effects)**
- After a successful upload, a green circle and tick draw themselves on that document card, then disappear. A file uploaded "anyway" after an AI warning gets no tick.
- Deadlines page: the line grows from the left and the date pins drop in one after another, only when the page opens (not on every click).
- Document history window: the review log line draws down and its entries appear in turn.
- The UNT score counts up to its value on the UNT and eligibility pages.
- The notification bell rings when you have unread notifications, and again when a new one arrives.
- Theme switch: colours cross-fade and the moon or sun icon turns.

All of this is visual only. With "reduce motion" turned on in the system settings nothing moves and nothing is hidden. Without the library files the site works as before.

## Opening from other devices
- `npm start` now also prints the address for phones and laptops on the same Wi-Fi.
- New `.env` option `HOST`:
  - empty: open on the Wi-Fi network;
  - `127.0.0.1`: this computer only (use it with cloudflared together with `TRUST_PROXY=1`).

## Verified (actually run)
| Check | Result |
|---|---|
| New browser test for the animations (desktop, phone, reduce motion) | 27/27 |
| `npm test` | 53/53 |
| Round 12 browser test (email change, devices) | 23/23 |
| Round 11 animation checks | 19/19 |
| Round 10 checks (reset by code, AI check) | 42/42 |
| Old v1 database in the browser | no page errors |
| Whole-site regression | 156 checks, all passed |
| Access over the local network (iPhone emulation): login, dashboard, devices | passed |

Screenshots: `screenshots-round13/`.

## To run
Unzip, run `cd backend && npm install`, then copy `backend/.env` and `backend/data/` from app24 and run `npm start`.
