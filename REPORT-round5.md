# SDU Smart Enrollment: round 5 report

Round 5 changes the home page only. It builds on round 4 (`REPORT-round4.md`). There is no database change and no
new migration, and the backend is untouched.

## 1. Changes

| Request | Change |
|---|---|
| Remove Log in / Register from the home page | The forms moved to the new `login.html`; the home page has no forms |
| Use the campus photo elegantly | Full-screen hero (100vh) with the photo as background, a dark-blue gradient from the left and bottom so the text stays readable, and a slow zoom-in on load that is switched off with "reduce motion" |
| Replace the "opened in 1996… 82%…" text | New text about the platform (see below); no university facts are claimed |
| Hero in the style of sdu.edu.kz | Translucent pill-shaped navigation, a large serif heading and an uppercase eyebrow |
| Apply now and Log in open separate pages | Apply now → `login.html#register`, Log in → `login.html` |

The new home page text:

* Heading: "Your path to SDU starts here".
* Text: "Apply to SDU's bachelor's programs online. Create an account, upload your documents, add your UNT
  results, choose a program and follow every step of your application in one place."
* Three tiles: Documents online, Programs that fit, Status and deadlines.
* Footer: address, phone, email and sdu.edu.kz.

The login page:

* It has the same forms, validation and availability checks as before, with "← Back to home".
* On desktop the photo stays fixed on the left with "Your application, step by step". On a phone the photo is a
  short strip at the top.

Other behaviour:

* A signed-in visitor sees "My account" on the home page instead of Log in and Apply now.
* Pages that need a session, and an expired session, now go to `login.html`. Logging out returns to the home
  page.

## 2. Files changed

* `frontend/index.html`: rewritten as the hero.
* `frontend/login.html`: new; the forms and script moved here from the old home page.
* `frontend/img/sdu-campus.jpg` (2400 px, 526 KB) and `sdu-campus-sm.jpg` (1200 px, 169 KB): phones load the
  smaller one.
* `frontend/css/main.css`:
  * removed the old landing block and the unused `auth-aside`, `journey` and `auth-layout` rules;
  * added the `hero` and `auth-split` styles.
* `frontend/js/api.js` and `frontend/js/dashboard.js`: redirects to `login.html`.
* `frontend/help.html` and `frontend/forgot-password.html`: links to `login.html`.
* `README.md`.

## 3. Tests actually run

* **Backend:** `npm test`: 36 tests, all pass (on the final code and on a clean extract of the zip).
* **Browser** (Playwright, Chromium, 1360×900 and 390×844 with touch): 122 checks, all passed. They include
  everything from round 4, plus:
  * the home page has no forms;
  * the 1996 / 82% text is gone;
  * the photo is the hero background and the image file is served;
  * the hero fills the screen;
  * Apply now opens the register form on `login.html`, and Log in opens the login form;
  * Back to home works;
  * the dashboard without a session redirects to `login.html`;
  * each logout returns to the home page and logging in again goes through its Log in button;
  * no horizontal scroll on the mobile home and login pages.
* **Round 1 fixture upgrade** (legacy accounts): passed with no page errors.
* **Console:** only the two deliberate 400 responses from the invalid-upload and invalid-settings tests.

## 4. Remaining issues

* The campus photo was supplied in this conversation. If SDU's permission is needed to publish it, check that
  before going live.
* The serif heading uses the system Georgia font, because the content security policy allows no external fonts.
* Browser checks ran in Chromium only. They were not run in Safari, in Firefox or on a physical phone.
