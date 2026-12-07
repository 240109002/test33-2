# Round 14 report: email notifications, automatic document validation, FAQ search

Built on round 13 (`REPORT-round13.md`). The database is upgraded by two new migrations (015, 016) that only add
columns, one table and FAQ rows; existing users, applications, documents and files are kept. Copy your `.env` and
`data` folder as usual, then run `npm install` (one new package, `unpdf`, and security updates of three existing ones).

## 1. Receive notifications (email)
- Every notification the site already shows is now also emailed for four types: **deadline reminders**, **document
  checks** (approved / needs a new file), **application status** (submitted, under review, decision, enrollment
  completed, UNT check, dormitory) and **announcements**.
- Deadlines: an email a few days before (the admin's "reminder days" setting, 3 by default), **1 day before** and
  **on the day**. Reminders already sent before this version are not sent again.
- Each notification is emailed **once**. If the mail server is down, it is retried hourly, up to 3 times within a day.
- Notifications page → **Email notifications**: a switch for each type, saved at once. Notifications on the site
  keep arriving either way. An emailed notification has a small "✉ Emailed" tag.
- The email has the title, the message, an "Open SDU Smart Enrollment" button that opens the right page, and a link
  to turn the emails off.
- Needs the SMTP settings in `.env` (the ones you already use for password reset).

## 2. Automatic document validation
Two steps, in this order:

**Instant checks (no AI, no key needed).** Before anything is saved:
- the file is not cut off or damaged;
- a photo or scan is big enough to read: at least 400 px on the shorter side (200 px for the 3×4 photo). The browser
  checks this before uploading, so the answer is immediate;
- a PDF has no password;
- it is not the same file as another of your documents ("This is the same file you already uploaded as Identity
  document"), and not the very file that was sent back for correction.

**AI decision (needs a key, see below).** The AI gets the file, a description of the document (from your samples:
ID card, UNT results, attestat, 3×4 photo, medical certificate 075/у) and the applicant's name and IIN to compare.
- Right document, readable, name/IIN match, high confidence → **approved automatically**. The applicant sees
  "✓ Approved by AI check" and gets a notification and an email.
- Wrong document, unreadable, or **someone else's document** (name or IIN differs) → **rejected with the reason**
  before saving. The applicant chooses another file, or presses "Upload anyway", and an officer decides.
- Anything unclear (medium confidence, name not visible) → saved as "under review" for an officer.
- **Officers can change every automatic decision** (request a correction or reject); the review window says
  "Approved automatically by the AI check". Every AI decision is in the document's review log as "ai".
- Admin → Settings shows which AI is on, and has a switch for automatic approval (on by default; off = the AI
  only advises).

**Which AI.** You asked for DeepSeek and free options. All of these work; put **one** key into `backend/.env`:

| Provider | Cost | `.env` | Notes |
| --- | --- | --- | --- |
| Google Gemini | free tier | `GEMINI_API_KEY=...` (key at aistudio.google.com, with a **personal Gmail**) | Recommended to try. A university account was refused the free tier ("free tier is not available for this project"). Default model `gemini-3.8-flash` (Google retired 2.5 Flash for new users). On the free tier Google may use the data to improve its products. |
| DeepSeek | paid, very cheap | `DEEPSEEK_API_KEY=...` (platform.deepseek.com, top up the balance) | Files go to DeepSeek's servers. |
| Ollama on your Mac | free | `AI_PROVIDER=ollama` (no key) | Install Ollama, run `ollama pull qwen3-vl:8b-instruct`. Files never leave the computer; needs ~16 GB RAM, slower. |
| OpenRouter | free models | `OPENROUTER_API_KEY=...` | Random free model, small limits; not recommended for ID documents. |
| Anthropic Claude | paid | `ANTHROPIC_API_KEY=...` | As in round 10. |

**If Gemini answers slowly or not at all.** On your Mac a test showed that Node (unlike curl) waited forever on
Google over IPv6. The server now connects over IPv4 first (`DNS_ORDER`, default `ipv4first`). When Google says the
model is overloaded (503, "high demand"), the check tries `gemini-3.5-flash`, then `gemini-flash-lite-latest`
(`AI_FALLBACK_MODELS` to choose others). If all are busy, the file is saved for an officer, as before.

Restart the server after changing `.env`; the start-up log and Admin → Settings show the AI that is on.
DeepSeek, Gemini, OpenRouter and Ollama read pictures, not PDF files: from a PDF the scanned pages and the text are
sent. A PDF with neither goes straight to an officer. Without any key the site works as before (no AI, instant
checks still on).

I could not test with a real DeepSeek or Gemini key (I have none). The requests follow their official
documentation and were tested against a local stand-in that answers the same way; when the real service rejects
"JSON mode" with pictures, the request is repeated without it. Please try one real upload after adding a key.

## 3. FAQ search
- Results appear **while you type** (no waiting for the server), the best answer first and already opened, the
  matching words highlighted.
- Finds word beginnings ("doc"), **typos** ("dedline" → deadlines) and common **Russian and Kazakh** words
  ("пароль забыл", "как сменить почту", "ҰБТ", "фото не принимает").
- Topic chips (Documents, UNT, Account, Notifications, …), "Popular" questions, "Was this helpful? Yes / No".
- Nothing found → "Ask the assistant" sends the question to the assistant, which now uses the same search.
- Admin → FAQ: views and "helpful %" per question, and **Searches with no answer** (what applicants looked for and
  did not find) with an "Add answer" button.
- Ten new FAQ entries explain how the platform works (document check, statuses, email settings, password, email
  change, devices, deadlines). No SDU rules, fees, quotas or dates were invented.
- Press `/` to jump to the search box. Works on the public Help page and in the dashboard, on phones too.

## Other changes
- Pressing Esc now closes information windows even after clicking inside them.
- `npm audit` found known issues in `multer`, `nodemailer` and `body-parser`; they were updated within their
  current major versions (`npm audit` now reports 0).

## Database
- `015_notification_email`: four new columns on `notifications`.
- `016_ai_decisions_faq_search`: `settings.ai_auto_approve`, `documents.sha256`, `documents.ai_auto_decided`, three
  counters on `faq`, a new table `faq_searches`, ten FAQ rows (only if not already there).
- Nothing is deleted or reset; a backup copy is written before the migration as before.

## Verified (actually run)
| Check | Result |
| --- | --- |
| `npm test` (API tests; 9 new: email, instant checks, AI decisions with a DeepSeek-style stand-in, FAQ search) | 67 / 67 passed (incl. Gemini request format and busy-model fallback) |
| Round 14 browser checks (`r14`): instant checks, AI auto-approval, wrong person, duplicate, email settings, emails received, FAQ search on dashboard / public page / phone / dark, admin settings and FAQ stats, officer review window and override | 40 / 40 passed |
| Earlier browser suites: main flow, round 10, 12, 13, animations, old v1 database | all passed (156 main checks, 42, 23, 27, 19; old database opens with no page errors) |
| Real Gemini call | on your Mac: key accepted, `gemini-3.8-flash` reachable over IPv4 (200 in 0.5 s) and sometimes busy (503). A full upload with the new version is still to be confirmed by you |
| Real DeepSeek / Ollama call | **not run** (no key here) |

Two earlier test scripts were changed: they used the same file for every document, which the new duplicate check now
correctly refuses, and one looked for the first email to an applicant, which is now a notification email.

Screenshots: `screenshots-round14/`.
