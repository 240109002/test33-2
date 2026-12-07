// Applies any pending database migrations (they also run automatically on server start).
// An existing database is backed up to data/backups/ before it is changed.
const db = require("../db");

const applied = db.prepare("SELECT id, applied_at FROM schema_migrations ORDER BY id").all();
console.log(`Database: ${db.DB_PATH}`);
for (const m of applied) console.log(`  ✓ ${m.id}  (${m.applied_at})`);
const counts = ["users", "applications", "documents", "programs", "faculties"].map((t) => `${t}: ${db.prepare(`SELECT COUNT(*) c FROM ${t}`).get().c}`);
console.log(`Row counts — ${counts.join(", ")}`);
