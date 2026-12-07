# SDU Smart Enrollment: round 6 report

This round is a visual change only, built on round 5 (`REPORT-round5.md`). There is no backend change and no
database change.

## 1. Changes

**Home page and login page:**
* Removed from the home page: the paragraph "Apply to SDU's bachelor's programs online…" and the three
  01 / 02 / 03 tiles.
* Removed from the login page: the subtitle "Documents, UNT results, program choice and status updates, all in
  one account."
* The heading, buttons and footer are unchanged.

**Portal (applicant, officer and admin pages), in the style of sdu.edu.kz:**
* **Palette:** deep navy is the primary colour (`#232a6e`, rail `#1f2363` → `#151842`), with orange accents
  (`#ef8a3c`).
* **Sidebar:**
  * navy gradient with white icons and labels;
  * the active item has a lighter background, an orange bar and an orange icon;
  * counters are orange;
  * the same look applies to the mobile menu.
* **Headings:** page and card headings use a serif font, and page eyebrows have an orange line.
* **Overview banner:** the campus photo under a navy gradient, a serif "Hello, …!", and the application number
  and status as pills. The progress ring is orange.
* **Stepper:** completed steps are navy; the current step has an orange ring.
* **Next steps:** orange dots, an arrow on each item, and a small shift with an orange border on hover.
* **Buttons:** rounded (pill-shaped). The file picker button is styled.
* **Deadlines:** the day numbers use the serif font, the countdown has navy tiles, and the next deadline on the
  timeline is orange.
* Every rule is in one block at the end of `css/main.css`, plus the palette in `:root`. No HTML or JS changed in
  the portal.

## 2. Files changed

* `frontend/index.html`
* `frontend/login.html`
* `frontend/css/main.css`
* `README.md`

## 3. Tests actually run

* **Backend:** `npm test`: 36 tests, all pass (on the code and on a clean extract of the zip).
* **Browser:** 122 checks (desktop and mobile), all passed. The only console messages are the two deliberate
  400 responses from the validation tests.
* **Removed texts:** a separate check confirmed that the "Apply to SDU's bachelor's programs online" text, the
  01–03 tiles and the "all in one account" subtitle are gone.
* **Screenshots:** the overview, documents and deadlines pages on desktop and mobile, the expanded sidebar and
  the mobile menu, with no page errors.

## 4. Remaining issues

* The serif font is the system Georgia, because the content security policy allows no external fonts.
* I checked the dark theme only for the colours that changed, not page by page.
