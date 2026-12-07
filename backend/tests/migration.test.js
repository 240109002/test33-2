// 18 & 20: an existing v1 database (created by the original project code, see
// tests/fixtures/legacy-v1-university.db) is upgraded without losing records.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const Database = require("better-sqlite3");

const fixture = path.join(__dirname, "fixtures", "legacy-v1-university.db");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sdu-migrate-"));
const dbFile = path.join(dir, "university.db");
fs.copyFileSync(fixture, dbFile);
process.env.SKIP_MIGRATION_BACKUP = "0";

const { setupEnv, startServer } = require("./helpers");
setupEnv({ dbFile });

const legacy = new Database(fixture, { readonly: true });
const before = {
  users: legacy.prepare("SELECT id, iin, email, full_name, role, password_hash FROM users ORDER BY id").all(),
  applications: legacy.prepare("SELECT * FROM applications ORDER BY id").all(),
  documents: legacy.prepare("SELECT * FROM documents ORDER BY id").all(),
  notifications: legacy.prepare("SELECT COUNT(*) c FROM notifications").get().c,
  programs: legacy.prepare("SELECT id, university, program_name FROM programs ORDER BY id").all(),
  faq: legacy.prepare("SELECT COUNT(*) c FROM faq").get().c,
  settings: legacy.prepare("SELECT * FROM settings").get(),
  deadlines: legacy.prepare("SELECT id, title, due_date FROM deadlines ORDER BY id").all(),
};
legacy.close();

let api;
test.before(async () => {
  api = await startServer();
});
test.after(async () => api.close());

test("18. migrations preserve every legacy user, application, document and setting", () => {
  const db = require("../db");
  const users = db.prepare("SELECT id, iin, email, full_name, role, password_hash, first_name, last_name, middle_name, name_needs_review FROM users ORDER BY id").all();
  assert.equal(users.length, before.users.length);
  for (const old of before.users) {
    const now = users.find((u) => u.id === old.id);
    assert.equal(now.iin, old.iin);
    assert.equal(now.email, old.email);
    assert.equal(now.full_name, old.full_name, "original full_name is kept");
    assert.equal(now.password_hash, old.password_hash);
    assert.equal(now.role, old.role);
  }
  const split = Object.fromEntries(users.map((u) => [u.full_name, [u.first_name, u.last_name, u.middle_name]]));
  assert.deepEqual(split["Aruzhan Serikova"], ["Aruzhan", "Serikova", null]);
  assert.deepEqual(split["Zhumabekov Daniyar Askarovich"], ["Daniyar", "Zhumabekov", "Askarovich"], "Last First Patronymic order");
  assert.deepEqual(split["Nurlan"], ["Nurlan", null, null], "single word kept, flagged for review");
  assert.ok(users.every((u) => u.name_needs_review === 1), "automatic splits are flagged for the user to confirm");

  const apps = db.prepare("SELECT * FROM applications ORDER BY id").all();
  assert.equal(apps.length, before.applications.length);
  const sduApp = apps.find((a) => a.id === 1);
  assert.equal(sduApp.program_id, 1, "SDU program choice kept");
  assert.equal(sduApp.ent_score, 124);
  assert.equal(sduApp.grant_confirmed, 1, "legacy column value is preserved (but no longer used)");
  assert.equal(sduApp.dorm_status, "approved");
  const kbtuApp = apps.find((a) => a.id === 3);
  assert.equal(kbtuApp.program_id, null, "non-SDU program is no longer selected");
  assert.equal(kbtuApp.legacy_program_id, 3, "but the old choice is kept");

  const docs = db.prepare("SELECT * FROM documents ORDER BY id").all();
  assert.equal(docs.length, before.documents.length);
  for (const old of before.documents) {
    const now = docs.find((d) => d.id === old.id);
    assert.equal(now.file_path, old.file_path);
    assert.equal(now.doc_type, old.doc_type);
    assert.equal(now.status, old.status === "pending" ? "under_review" : old.status);
    assert.ok(now.requirement_id, "linked to the new checklist");
  }
  assert.ok(db.prepare("SELECT COUNT(*) c FROM notifications").get().c >= before.notifications);
  const programs = db.prepare("SELECT id, university, program_name, is_active FROM programs").all();
  for (const old of before.programs) assert.ok(programs.some((p) => p.id === old.id && p.program_name === old.program_name), "no program deleted");
  assert.ok(programs.filter((p) => p.university !== "Suleyman Demirel University").every((p) => !p.is_active), "other universities deactivated");
  assert.ok(db.prepare("SELECT COUNT(*) c FROM faq").get().c >= before.faq);
  const settings = db.getSettings();
  assert.equal(settings.submission_address, before.settings.submission_address);
  assert.equal(settings.dorm_taken_spots, before.settings.dorm_taken_spots);
  const unt = db.prepare("SELECT * FROM unt_results WHERE application_id = 1").get();
  assert.equal(unt.total_score, 124);
  assert.equal(unt.status, "incomplete", "legacy score without subjects must be completed by the applicant");
  assert.ok(fs.readdirSync(path.join(dir, "backups")).some((f) => f.endsWith(".db")), "a backup was written before migrating");

  // 006: deadlines table rebuilt (due date optional) without losing a row, id or date.
  const deadlines = db.prepare("SELECT id, title, due_date, status FROM deadlines ORDER BY id").all();
  for (const old of before.deadlines) {
    const now = deadlines.find((d) => d.id === old.id);
    assert.deepEqual([now.title, now.due_date], [old.title, old.due_date]);
    assert.equal(now.status, "unverified", "legacy dates are not shown as confirmed");
  }
  assert.equal(db.prepare("PRAGMA table_info(deadlines)").all().find((c) => c.name === "due_date").notnull, 0);
  assert.ok(db.prepare("SELECT COUNT(*) c FROM program_threshold_history").get().c >= 30);
});

test("20. the upgraded database keeps working: legacy users log in and see their data", async () => {
  const db = require("../db");
  const bcrypt = require("bcryptjs");
  // The fixture's applicants were registered with password Passw0rd1 by the original code.
  const user = db.prepare("SELECT * FROM users WHERE iin = '333333333333'").get();
  assert.ok(bcrypt.compareSync("Passw0rd1", user.password_hash));
  const login = await api.post("/api/auth/login", { body: { login: "333333333333", password: "Passw0rd1" } });
  assert.equal(login.status, 200);
  const me = await api.get("/api/me", { token: login.data.token });
  assert.equal(me.status, 200);
  assert.equal(me.data.applicant.first_name, "Aruzhan");
  assert.equal(me.data.program.code, "6B06101");
  assert.equal(me.data.unt.total_score, 124);
  assert.ok(me.data.tasks.some((t) => /profile subjects/.test(t.text)), "asks to complete legacy UNT data");
  assert.notEqual(me.data.assessment.status, "potential_grant", "legacy 'grant confirmed' is not carried over as a grant");
  const docs = me.data.documents.filter((d) => d.document);
  assert.ok(docs.some((d) => d.code === "identity" && d.status === "approved"));

  const kbtu = await api.post("/api/auth/login", { body: { login: "daniyar@example.kz", password: "Passw0rd1" } });
  const kme = await api.get("/api/me", { token: kbtu.data.token });
  assert.equal(kme.data.program, null);
  assert.equal(kme.data.legacy_program.university, "KBTU (Kazakh-British Technical University)");
  const photo = kme.data.documents.find((d) => d.code === "photo");
  assert.equal(photo.status, "rejected");
  assert.equal(photo.document.reviewer_comment, "Blurry photo");
  assert.equal(photo.can_upload, true);

  const officer = await api.post("/api/auth/login", { body: { login: "officer@enroll.kz", password: "officer123" } });
  assert.equal(officer.status, 200, "legacy staff accounts still work");
  const list = await api.get("/api/officer/applications", { token: officer.data.token });
  assert.equal(list.data.total, 3);
});

test("running the migrations again is a no-op", () => {
  const { runMigrations } = require("../lib/migrations");
  const db = require("../db");
  const counts = db.prepare("SELECT (SELECT COUNT(*) FROM users) u, (SELECT COUNT(*) FROM programs) p, (SELECT COUNT(*) FROM documents) d").get();
  assert.deepEqual(runMigrations(db), []);
  assert.deepEqual(db.prepare("SELECT (SELECT COUNT(*) FROM users) u, (SELECT COUNT(*) FROM programs) p, (SELECT COUNT(*) FROM documents) d").get(), counts);
});

test("migration 009 restores mis-decoded upload names and leaves other names alone", () => {
  const Database = require("better-sqlite3");
  const { MIGRATIONS } = require("../lib/migrations");
  const mem = new Database(":memory:");
  mem.exec("CREATE TABLE documents (id INTEGER PRIMARY KEY, file_name TEXT, status TEXT)");
  const garbled = Buffer.from("аттестат.pdf", "utf8").toString("latin1");
  const ins = mem.prepare("INSERT INTO documents (file_name, status) VALUES (?, ?)");
  for (const [name, status] of [[garbled, "approved"], ["café.pdf", "under_review"], ["id-card.png", "approved"], ["паспорт.png", "under_review"], [null, "missing"]]) ins.run(name, status);
  MIGRATIONS.find((m) => m.id === "009_repair_upload_file_names").up(mem);
  const rows = mem.prepare("SELECT file_name, status FROM documents ORDER BY id").all();
  assert.deepEqual(rows.map((r) => r.file_name), ["аттестат.pdf", "café.pdf", "id-card.png", "паспорт.png", null]);
  assert.deepEqual(rows.map((r) => r.status), ["approved", "under_review", "approved", "under_review", "missing"]);
});
