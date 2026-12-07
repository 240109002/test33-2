require("./lib/env");
const fs = require("fs");
const path = require("path");
const Database = require("better-sqlite3");
const { runMigrations } = require("./lib/migrations");

// DB_PATH lets tests and other environments use a different file. Default: backend/data/university.db
const DB_PATH = process.env.DB_PATH ? path.resolve(__dirname, process.env.DB_PATH) : path.join(__dirname, "data", "university.db");
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const isNewFile = !fs.existsSync(DB_PATH);

const db = new Database(DB_PATH);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");
db.pragma("busy_timeout = 5000");

// Original (v1) schema. Kept exactly so that an existing database and a fresh one start from the
// same base; everything newer is added by the versioned migrations in lib/migrations.js.
db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  iin TEXT UNIQUE NOT NULL,
  phone TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  full_name TEXT,
  role TEXT NOT NULL DEFAULT 'applicant',
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS programs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  university TEXT NOT NULL,
  program_name TEXT NOT NULL,
  required_documents TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS applications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  program_id INTEGER REFERENCES programs(id),
  university TEXT,
  ent_score INTEGER,
  grant_confirmed INTEGER DEFAULT 0,
  progress_percent INTEGER DEFAULT 0,
  dorm_requested INTEGER DEFAULT 0,
  dorm_status TEXT DEFAULT 'not_applied',
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  application_id INTEGER NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  doc_type TEXT NOT NULL,
  file_name TEXT,
  file_path TEXT,
  status TEXT DEFAULT 'pending',
  reviewer_comment TEXT,
  uploaded_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS deadlines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  due_date TEXT NOT NULL,
  program_id INTEGER REFERENCES programs(id)
);

CREATE TABLE IF NOT EXISTS faq (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  question TEXT NOT NULL,
  answer TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  submission_address TEXT,
  submission_hours TEXT,
  dorm_total_spots INTEGER DEFAULT 50,
  dorm_taken_spots INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS grant_options (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  iin TEXT NOT NULL,
  university TEXT NOT NULL,
  UNIQUE (iin, university)
);

CREATE TABLE IF NOT EXISTS university_offices (
  university TEXT PRIMARY KEY,
  address TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message TEXT NOT NULL,
  is_read INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);
`);

// v1 column additions (kept for databases created by early versions).
function ensureColumn(table, column, definition) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (!cols.includes(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}
ensureColumn("applications", "ent_score", "INTEGER");
ensureColumn("applications", "university", "TEXT");
ensureColumn("users", "preferences", "TEXT");
ensureColumn("settings", "dorm_total_spots", "INTEGER DEFAULT 50");
ensureColumn("settings", "dorm_taken_spots", "INTEGER DEFAULT 0");
db.exec(`
  CREATE UNIQUE INDEX IF NOT EXISTS users_iin_nocase_unique ON users(iin COLLATE NOCASE);
  CREATE UNIQUE INDEX IF NOT EXISTS users_email_nocase_unique ON users(email COLLATE NOCASE);
`);
db.prepare(
  `INSERT OR IGNORE INTO settings (id, submission_address, submission_hours, dorm_total_spots, dorm_taken_spots)
   VALUES (1, ?, ?, ?, ?)`
).run("SDU Admissions Office (address not configured yet)", "Mon–Fri 9:00–17:00", 50, 0);

// Before changing an existing database, write a full copy next to it (data/backups/).
function backupBeforeMigrating(pending) {
  if (isNewFile || process.env.SKIP_MIGRATION_BACKUP === "1") return;
  const hasData = db.prepare("SELECT COUNT(*) c FROM users").get().c > 0;
  if (!hasData) return;
  const dir = path.join(path.dirname(DB_PATH), "backups");
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const target = path.join(dir, `${path.basename(DB_PATH, ".db")}-before-${pending[0].id}-${stamp}.db`);
  db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
  console.log(`[migrations] Backup of the existing database written to ${target}`);
}

const applied = runMigrations(db, { backup: backupBeforeMigrating });
if (applied.length && !process.env.QUIET_MIGRATIONS) console.log(`[migrations] Applied: ${applied.join(", ")}`);

/**
 * Adds an in-app notification. Options: type (info|success|warning|action), title, link,
 * dedupe_key (the same key is never inserted twice for one user, used for reminders).
 */
// In-app notification. With a category (deadlines, documents, application, announcements, account) it is also
// emailed, if the user keeps that category on and SMTP is configured (lib/notify-mail.js, after this returns).
function notify(userId, message, options = {}) {
  const { type = "info", title = null, link = null, dedupe_key = null, category = null } = options;
  const info = db
    .prepare("INSERT OR IGNORE INTO notifications (user_id, message, type, title, link, dedupe_key, category, email_status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .run(userId, message, type, title, link, dedupe_key, category, category ? "pending" : null);
  if (info.changes > 0 && category) require("./lib/notify-mail").queue(info.lastInsertRowid);
  return info.changes > 0;
}

function audit(req, action, entity, entityId, details) {
  db.prepare("INSERT INTO audit_log (actor_id, actor_role, action, entity, entity_id, details, ip) VALUES (?, ?, ?, ?, ?, ?, ?)").run(
    req?.user?.id ?? null,
    req?.user?.role ?? "system",
    action,
    entity ?? null,
    entityId ?? null,
    details ? JSON.stringify(details) : null,
    req?.ip ?? null
  );
}

function getSettings() {
  return db.prepare("SELECT * FROM settings WHERE id = 1").get();
}

module.exports = db;
module.exports.notify = notify;
module.exports.audit = audit;
module.exports.getSettings = getSettings;
module.exports.DB_PATH = DB_PATH;
