# Round 12 report: email change by code, signed-in devices

## What was added

**Email change by code** (Profile → Email → "Change")
- The email field is read-only. The dialog asks for the new address and the current password.
- A 6-digit code goes to the **new** address. It is valid for 15 minutes, stored only as a salted hash, can be resent once a minute, and is locked after 5 wrong tries.
- The account keeps the old address until the code is entered. A "Waiting for confirmation" hint with "Enter code" stays on the profile, and the change can be cancelled.
- After the code is confirmed:
  - the address changes;
  - a notification is added;
  - the **old** address receives "Your email was changed" with the new address partly hidden.
- The server refuses:
  - the same address;
  - an address used by another account (checked again at confirmation);
  - a wrong password;
  - requests when SMTP is not set up (503, and the dialog explains this).
- `PUT /api/profile` no longer changes the email, so the code cannot be bypassed.

**Signed-in devices** (Profile → "Signed in on N devices" → "Manage")
- Every login is stored in the new `user_sessions` table and the token carries its id.
- The list shows the browser and system, "This device", last activity and the sign-in time.
- "Sign out" ends one device: its next request is refused and it returns to the login page.
- "Sign out of all other devices" ends all the others, and this device stays signed in.
- Logging out ends only the current device.
- Changing the password ends the other devices; a password reset ends all of them.
- Tokens from earlier versions keep working until they expire.

**Database**: migration `014_sessions_and_email_change` only creates two new tables. On a copy of your database from app23, users, applications, documents and notifications kept the same counts, and the integrity check returned "ok". The copy was deleted afterwards and is not in the archive.

Your own edits from app23 were kept: the background image, `center 30%`, and no opacity in light mode.

## Verified (actually run)
| Check | Result |
|---|---|
| `npm test` (API, includes a new sessions-email.test.js) | 53/53 |
| Browser: devices and email change, with a local SMTP server, 3 screen sizes, dark and phone | 23/23 |
| Browser regression of the whole site | 156 checks, all passed |
| Round 10 browser checks (reset by code, AI check) | 42/42 |
| Animations | 19/19 |
| Old v1 database upgraded in the browser | passed, no page errors |
| Migration on a copy of your database | 13 → 14 migrations, data unchanged |

Screenshots: `screenshots-round12/`.

## To run
Unzip, run `cd backend && npm install`, then copy your `backend/.env` and `backend/data/` from the previous folder and run `npm start`. Migration 014 runs once, after an automatic backup of the database. Email change needs SMTP, which is already set up in your `.env` (Mailjet).
