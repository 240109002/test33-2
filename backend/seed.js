// Safe, idempotent demo/bootstrap data.
// - Never deletes or overwrites existing rows; it only inserts what is missing.
// - The SDU catalog itself (faculties, programs, subjects, document checklist) is created by the
//   database migrations, so it exists even if this script is never run.
// Usage:
//   npm run seed                 -> staff accounts (if missing) + FAQ/address
//   npm run seed -- --demo-applicant   -> also a demo applicant account
// Passwords come from SEED_ADMIN_PASSWORD / SEED_OFFICER_PASSWORD / SEED_APPLICANT_PASSWORD,
// otherwise strong random passwords are generated and printed once.
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const db = require("./db");
const { iinCheckDigit, passwordError } = require("./lib/validators");
const workflow = require("./lib/workflow");

const args = new Set(process.argv.slice(2));

function password(envName) {
  const fromEnv = process.env[envName];
  if (fromEnv) {
    const problem = passwordError(fromEnv);
    if (problem) throw new Error(`${envName}: ${problem}`);
    return { value: fromEnv, generated: false };
  }
  return { value: `Sdu-${crypto.randomBytes(6).toString("base64url")}9`, generated: true };
}

function iin(prefix11) {
  for (let serial = 0; serial < 1000; serial += 1) {
    const candidate = prefix11.slice(0, 7) + String(serial).padStart(4, "0");
    const check = iinCheckDigit(candidate);
    if (check !== null) return candidate + check;
  }
  throw new Error("Could not build a demo IIN");
}

const created = [];
function ensureUser({ iin: userIin, email, phone, first, last, role, envName }) {
  const existing = db.prepare("SELECT id, role FROM users WHERE email = ? OR iin = ?").get(email, userIin);
  if (existing) return { id: existing.id, created: false };
  const pw = password(envName);
  const info = db
    .prepare("INSERT INTO users (iin, phone, email, password_hash, full_name, first_name, last_name, role, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))")
    .run(userIin, phone, email, bcrypt.hashSync(pw.value, 10), `${first} ${last}`, first, last, role);
  created.push({ role, email, iin: userIin, password: pw.generated ? pw.value : "(from " + envName + ")" });
  return { id: info.lastInsertRowid, created: true };
}

db.transaction(() => {
  // Legacy installations already have officer@enroll.kz / admin@enroll.kz; they are left untouched.
  ensureUser({ iin: iin("900101300000"), email: "admin@sdu-enroll.local", phone: "+7 701 000 00 02", first: "Platform", last: "Administrator", role: "admin", envName: "SEED_ADMIN_PASSWORD" });
  ensureUser({ iin: iin("910202400000"), email: "officer@sdu-enroll.local", phone: "+7 701 000 00 01", first: "Admissions", last: "Officer", role: "officer", envName: "SEED_OFFICER_PASSWORD" });

  const settings = db.getSettings();
  if (/not configured/i.test(settings.submission_address || "")) {
    db.prepare("UPDATE settings SET submission_address = ?, submission_hours = ? WHERE id = 1").run(
      "SDU Admissions Office, Abylai Khan St. 1/1, Kaskelen (demo address from the original project, verify before use)",
      "Mon–Fri 9:00–17:00 (demo hours, verify before use)"
    );
  }

  // No demo deadlines with invented days. The 2027 planning periods (month level, marked "Estimated")
  // come from migration 007; exact dates are added in Admin → Deadlines once SDU publishes them.
})();

if (args.has("--demo-applicant")) {
  const { id, created: isNew } = ensureUser({
    iin: iin("061002551953"),
    email: process.env.SEED_APPLICANT_EMAIL || "applicant@sdu-enroll.local",
    phone: "+7 707 273 17 02",
    first: "Torekhan",
    last: "Tolen",
    role: "applicant",
    envName: "SEED_APPLICANT_PASSWORD",
  });
  workflow.getApplicationForUser(id);
  if (isNew) db.notify(id, "Demo applicant account created by the seed script.", { title: "Demo account" });
}

console.log("Seed finished. Existing data was not changed.");
if (created.length) {
  console.log("New accounts (shown once, store these passwords now):");
  for (const c of created) console.log(`  ${c.role.padEnd(9)} ${c.email.padEnd(28)} IIN ${c.iin}  password: ${c.password}`);
} else {
  console.log("No new accounts were needed.");
}
