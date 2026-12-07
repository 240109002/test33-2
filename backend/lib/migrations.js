// Versioned, backward-compatible migrations.
// Rules: never DROP a table or column, never DELETE user data, only ADD columns/tables and
// backfill new columns from existing data. Each migration runs once, inside a transaction,
// and is recorded in schema_migrations.

const { SDU, FACULTIES, SUBJECTS, COMBINATIONS, PROGRAMS, DOCUMENT_REQUIREMENTS, FAQ } = require("./catalog");
const OFFICIAL = require("./official-sdu");
const { repairMojibake } = require("./filenames");

function columns(db, table) {
  return db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
}

function ensureColumn(db, table, column, definition) {
  if (!columns(db, table).includes(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}

const PATRONYMIC = /(ovich|evich|ovna|evna|ichna|uly|ulы|kyzy|qyzy|ұлы|қызы|овна|евна|ович|евич)$/i;

// Splits a legacy free-text full name. Returns { first, last, middle, review }.
// review = 1 means the split was a guess (or impossible) and the user should confirm it.
function splitFullName(fullName) {
  const parts = String(fullName || "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 2) return { first: parts[0], last: parts[1], middle: null, review: 1 };
  if (parts.length === 3 && PATRONYMIC.test(parts[2])) {
    // Kazakhstan document order: Last First Patronymic
    return { first: parts[1], last: parts[0], middle: parts[2], review: 1 };
  }
  if (parts.length === 3) return { first: parts[0], middle: parts[1], last: parts[2], review: 1 };
  // 0, 1 or 4+ words: keep everything in first_name and ask the user to fix it.
  return { first: parts.join(" ") || null, last: null, middle: null, review: 1 };
}

const MIGRATIONS = [
  {
    id: "001_user_names_and_accounts",
    up(db) {
      ensureColumn(db, "users", "first_name", "TEXT");
      ensureColumn(db, "users", "last_name", "TEXT");
      ensureColumn(db, "users", "middle_name", "TEXT");
      ensureColumn(db, "users", "name_needs_review", "INTEGER NOT NULL DEFAULT 0");
      ensureColumn(db, "users", "is_active", "INTEGER NOT NULL DEFAULT 1");
      ensureColumn(db, "users", "token_version", "INTEGER NOT NULL DEFAULT 0");
      ensureColumn(db, "users", "last_login_at", "TEXT");
      ensureColumn(db, "users", "updated_at", "TEXT");

      // Backfill split names from full_name. full_name itself is kept untouched.
      const rows = db.prepare("SELECT id, full_name FROM users WHERE first_name IS NULL AND last_name IS NULL").all();
      const update = db.prepare("UPDATE users SET first_name = ?, last_name = ?, middle_name = ?, name_needs_review = ? WHERE id = ?");
      for (const row of rows) {
        const s = splitFullName(row.full_name);
        update.run(s.first, s.last, s.middle, row.full_name ? s.review : 1, row.id);
      }
      db.prepare("UPDATE users SET email = lower(trim(email)) WHERE email <> lower(trim(email))").run();
    },
  },
  {
    id: "002_sdu_catalog",
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS faculties (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          code TEXT UNIQUE NOT NULL,
          name TEXT NOT NULL,
          description TEXT,
          sort_order INTEGER NOT NULL DEFAULT 0,
          is_active INTEGER NOT NULL DEFAULT 1,
          created_at TEXT DEFAULT (datetime('now'))
        );
        CREATE TABLE IF NOT EXISTS unt_subjects (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          code TEXT UNIQUE NOT NULL,
          name TEXT NOT NULL,
          is_active INTEGER NOT NULL DEFAULT 1
        );
        CREATE TABLE IF NOT EXISTS subject_combinations (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          subject1_id INTEGER NOT NULL REFERENCES unt_subjects(id),
          subject2_id INTEGER NOT NULL REFERENCES unt_subjects(id),
          is_active INTEGER NOT NULL DEFAULT 1,
          verified INTEGER NOT NULL DEFAULT 0,
          notes TEXT,
          UNIQUE (subject1_id, subject2_id),
          CHECK (subject1_id <> subject2_id)
        );
        CREATE TABLE IF NOT EXISTS program_combinations (
          program_id INTEGER NOT NULL REFERENCES programs(id) ON DELETE CASCADE,
          combination_id INTEGER NOT NULL REFERENCES subject_combinations(id) ON DELETE CASCADE,
          PRIMARY KEY (program_id, combination_id)
        );
        CREATE TABLE IF NOT EXISTS program_admission_rules (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          program_id INTEGER NOT NULL REFERENCES programs(id) ON DELETE CASCADE,
          admission_year INTEGER NOT NULL,
          min_total_score INTEGER,
          min_profile_score INTEGER,
          extra_requirements TEXT,
          grant_available INTEGER,
          grant_quota INTEGER,
          grant_reference_score INTEGER,
          paid_available INTEGER NOT NULL DEFAULT 1,
          paid_min_score INTEGER,
          tuition_amount INTEGER,
          tuition_currency TEXT NOT NULL DEFAULT 'KZT',
          tuition_year INTEGER,
          verified INTEGER NOT NULL DEFAULT 0,
          source_note TEXT,
          updated_at TEXT DEFAULT (datetime('now')),
          updated_by INTEGER REFERENCES users(id),
          UNIQUE (program_id, admission_year)
        );
      `);
      ensureColumn(db, "programs", "code", "TEXT");
      ensureColumn(db, "programs", "faculty_id", "INTEGER REFERENCES faculties(id)");
      ensureColumn(db, "programs", "description", "TEXT");
      ensureColumn(db, "programs", "study_formats", "TEXT");
      ensureColumn(db, "programs", "languages", "TEXT");
      ensureColumn(db, "programs", "duration_years", "INTEGER");
      ensureColumn(db, "programs", "is_active", "INTEGER NOT NULL DEFAULT 1");
      ensureColumn(db, "programs", "accepting_applications", "INTEGER NOT NULL DEFAULT 1");
      ensureColumn(db, "programs", "data_verified", "INTEGER NOT NULL DEFAULT 0");
      ensureColumn(db, "programs", "notes", "TEXT");
      ensureColumn(db, "programs", "updated_at", "TEXT");
      db.exec("CREATE UNIQUE INDEX IF NOT EXISTS programs_code_unique ON programs(code) WHERE code IS NOT NULL");

      // Settings for the admissions year and workflow.
      const now = new Date();
      const defaultYear = now.getMonth() >= 8 ? now.getFullYear() + 1 : now.getFullYear();
      ensureColumn(db, "settings", "current_admission_year", `INTEGER NOT NULL DEFAULT ${defaultYear}`);
      ensureColumn(db, "settings", "applications_open", "INTEGER NOT NULL DEFAULT 1");
      ensureColumn(db, "settings", "max_upload_mb", "INTEGER NOT NULL DEFAULT 10");
      ensureColumn(db, "settings", "require_documents_before_unt", "INTEGER NOT NULL DEFAULT 1");
      ensureColumn(db, "settings", "allow_reupload_approved", "INTEGER NOT NULL DEFAULT 0");
      ensureColumn(db, "settings", "dorm_enabled", "INTEGER NOT NULL DEFAULT 1");
      ensureColumn(db, "settings", "deadline_reminder_days", "INTEGER NOT NULL DEFAULT 3");
      ensureColumn(db, "settings", "unt_max_score", "INTEGER NOT NULL DEFAULT 140");
      ensureColumn(db, "settings", "contact_email", "TEXT");
      ensureColumn(db, "settings", "contact_phone", "TEXT");
      ensureColumn(db, "settings", "eligibility_note", "TEXT");
      ensureColumn(db, "settings", "updated_at", "TEXT");

      const insFaculty = db.prepare("INSERT OR IGNORE INTO faculties (code, name, description, sort_order) VALUES (?, ?, ?, ?)");
      for (const f of FACULTIES) insFaculty.run(f.code, f.name, f.description, f.sort_order);
      const insSubject = db.prepare("INSERT OR IGNORE INTO unt_subjects (code, name) VALUES (?, ?)");
      for (const [code, name] of SUBJECTS) insSubject.run(code, name);
      const subjectId = (code) => db.prepare("SELECT id FROM unt_subjects WHERE code = ?").get(code).id;
      const insCombo = db.prepare("INSERT OR IGNORE INTO subject_combinations (subject1_id, subject2_id, notes) VALUES (?, ?, ?)");
      for (const [a, b] of COMBINATIONS) insCombo.run(subjectId(a), subjectId(b), "Illustrative seed combination. Verify against official UNT rules.");
      const comboId = (key) => {
        const [a, b] = key.split("+");
        return db.prepare("SELECT id FROM subject_combinations WHERE subject1_id = ? AND subject2_id = ?").get(subjectId(a), subjectId(b)).id;
      };

      // Legacy SDU rows get the new university name; other universities are deactivated (kept, not deleted).
      db.prepare("UPDATE programs SET university = ? WHERE university LIKE '%Suleyman Demirel%' OR university = 'SDU'").run(SDU.fullName);
      db.prepare("UPDATE programs SET is_active = 0, accepting_applications = 0, notes = COALESCE(notes, 'Legacy program of another university. SDU Smart Enrollment is SDU-only, so this row is inactive and kept for history.') WHERE university <> ?").run(SDU.fullName);

      const legacyDocs = JSON.stringify(["ID Card", "UNT Certificate", "3x4 Photo"]);
      const facultyId = (code) => db.prepare("SELECT id FROM faculties WHERE code = ?").get(code).id;
      const year = db.prepare("SELECT current_admission_year y FROM settings WHERE id = 1").get()?.y || defaultYear;
      const linkCombo = db.prepare("INSERT OR IGNORE INTO program_combinations (program_id, combination_id) VALUES (?, ?)");
      const insRule = db.prepare(
        `INSERT OR IGNORE INTO program_admission_rules (program_id, admission_year, min_total_score, paid_available, verified, source_note)
         VALUES (?, ?, ?, 1, 0, 'Placeholder minimum for demonstration only. Not an official SDU or Ministry threshold.')`
      );
      for (const p of PROGRAMS) {
        let row = db.prepare("SELECT id FROM programs WHERE code = ?").get(p.code);
        if (!row) {
          // Reuse a legacy SDU program with the same name instead of creating a duplicate.
          row = db.prepare("SELECT id FROM programs WHERE code IS NULL AND university = ? AND lower(program_name) = lower(?)").get(SDU.fullName, p.name);
          if (row) db.prepare("UPDATE programs SET code = ? WHERE id = ?").run(p.code, row.id);
        }
        if (!row) {
          const info = db.prepare("INSERT INTO programs (university, program_name, required_documents, code) VALUES (?, ?, ?, ?)").run(SDU.fullName, p.name, legacyDocs, p.code);
          row = { id: info.lastInsertRowid };
        }
        db.prepare(
          `UPDATE programs SET faculty_id = COALESCE(faculty_id, ?), study_formats = COALESCE(study_formats, '["Full-time"]'),
           duration_years = COALESCE(duration_years, 4), notes = COALESCE(notes, ?), is_active = 1 WHERE id = ?`
        ).run(facultyId(p.faculty), p.note || "Faculty mapping, subject combinations and thresholds are unverified seed data.", row.id);
        for (const key of p.combos) linkCombo.run(row.id, comboId(key));
        insRule.run(row.id, year, p.min);
      }
      // Legacy SDU programs that are not in the supplied catalog stay, but stop accepting applications.
      db.prepare(
        "UPDATE programs SET is_active = 0, accepting_applications = 0, notes = 'Legacy program not in the supplied SDU catalog. Kept for existing applications; verify and reactivate if valid.' WHERE university = ? AND code IS NULL"
      ).run(SDU.fullName);
    },
  },
  {
    id: "003_application_workflow",
    up(db) {
      ensureColumn(db, "applications", "status", "TEXT NOT NULL DEFAULT 'draft'");
      ensureColumn(db, "applications", "faculty_id", "INTEGER REFERENCES faculties(id)");
      ensureColumn(db, "applications", "legacy_program_id", "INTEGER");
      ensureColumn(db, "applications", "admission_year", "INTEGER");
      ensureColumn(db, "applications", "correction_requested", "INTEGER NOT NULL DEFAULT 0");
      ensureColumn(db, "applications", "correction_comment", "TEXT");
      ensureColumn(db, "applications", "submitted_at", "TEXT");
      ensureColumn(db, "applications", "program_selected_at", "TEXT");
      ensureColumn(db, "applications", "eligibility_status", "TEXT");
      ensureColumn(db, "applications", "eligibility_details", "TEXT");
      ensureColumn(db, "applications", "eligibility_checked_at", "TEXT");
      ensureColumn(db, "applications", "decision_comment", "TEXT");
      ensureColumn(db, "applications", "final_funding", "TEXT");
      ensureColumn(db, "applications", "decided_by", "INTEGER REFERENCES users(id)");
      ensureColumn(db, "applications", "decided_at", "TEXT");
      ensureColumn(db, "applications", "dorm_requested_at", "TEXT");
      ensureColumn(db, "applications", "dorm_comment", "TEXT");
      ensureColumn(db, "applications", "updated_at", "TEXT");

      db.exec(`
        CREATE TABLE IF NOT EXISTS unt_results (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          application_id INTEGER UNIQUE NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
          total_score INTEGER,
          subject1_id INTEGER REFERENCES unt_subjects(id),
          subject2_id INTEGER REFERENCES unt_subjects(id),
          combination_id INTEGER REFERENCES subject_combinations(id),
          history_kz_score INTEGER,
          math_literacy_score INTEGER,
          reading_literacy_score INTEGER,
          profile1_score INTEGER,
          profile2_score INTEGER,
          certificate_number TEXT,
          test_year INTEGER,
          status TEXT NOT NULL DEFAULT 'submitted',
          reviewer_comment TEXT,
          reviewed_by INTEGER REFERENCES users(id),
          reviewed_at TEXT,
          legacy_import INTEGER NOT NULL DEFAULT 0,
          created_at TEXT DEFAULT (datetime('now')),
          updated_at TEXT DEFAULT (datetime('now'))
        );
        CREATE TABLE IF NOT EXISTS application_status_history (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          application_id INTEGER NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
          from_status TEXT,
          to_status TEXT NOT NULL,
          changed_by INTEGER REFERENCES users(id),
          actor_role TEXT,
          comment TEXT,
          created_at TEXT DEFAULT (datetime('now'))
        );
        CREATE INDEX IF NOT EXISTS ash_application ON application_status_history(application_id, id);
        CREATE INDEX IF NOT EXISTS applications_status ON applications(status);
      `);
      const duplicates = db.prepare("SELECT user_id FROM applications GROUP BY user_id HAVING COUNT(*) > 1").all();
      if (duplicates.length) console.warn(`[migrations] ${duplicates.length} user(s) have several applications; unique index skipped, the oldest one is used.`);
      else db.exec("CREATE UNIQUE INDEX IF NOT EXISTS applications_user_unique ON applications(user_id)");

      const year = db.prepare("SELECT current_admission_year y FROM settings WHERE id = 1").get().y;
      db.prepare("UPDATE applications SET admission_year = ? WHERE admission_year IS NULL").run(year);
      db.prepare("UPDATE applications SET university = ? WHERE university IS NULL OR university LIKE '%Suleyman Demirel%'").run(SDU.fullName);

      // Programs of other universities are no longer selectable: keep the old choice in legacy_program_id.
      const moved = db.prepare(
        `SELECT a.id, a.user_id, p.program_name, p.university FROM applications a JOIN programs p ON p.id = a.program_id
         WHERE p.university <> ?`
      ).all(SDU.fullName);
      for (const row of moved) {
        db.prepare("UPDATE applications SET legacy_program_id = program_id, program_id = NULL, university = ? WHERE id = ?").run(SDU.fullName, row.id);
        db.prepare("INSERT INTO notifications (user_id, message) VALUES (?, ?)").run(
          row.user_id,
          `The platform now handles admissions to Suleyman Demirel University only. Your earlier choice "${row.program_name}" (${row.university}) was saved in your history; please choose an SDU program.`
        );
      }
      db.prepare("UPDATE applications SET faculty_id = (SELECT faculty_id FROM programs WHERE programs.id = applications.program_id) WHERE program_id IS NOT NULL AND faculty_id IS NULL").run();

      // Legacy UNT scores (no subjects) become an incomplete UNT record the applicant must finish.
      db.prepare(
        `INSERT OR IGNORE INTO unt_results (application_id, total_score, status, legacy_import)
         SELECT id, ent_score, 'incomplete', 1 FROM applications WHERE ent_score IS NOT NULL`
      ).run();
      db.prepare("INSERT INTO application_status_history (application_id, from_status, to_status, actor_role, comment) SELECT id, NULL, status, 'system', 'Record migrated to SDU Smart Enrollment' FROM applications").run();
    },
  },
  {
    id: "004_document_requirements",
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS document_requirements (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          code TEXT UNIQUE NOT NULL,
          name TEXT NOT NULL,
          description TEXT,
          is_required INTEGER NOT NULL DEFAULT 1,
          applies_to_all INTEGER NOT NULL DEFAULT 1,
          accepted_formats TEXT NOT NULL DEFAULT 'pdf,jpg,jpeg,png',
          sort_order INTEGER NOT NULL DEFAULT 0,
          is_active INTEGER NOT NULL DEFAULT 1,
          created_at TEXT DEFAULT (datetime('now'))
        );
        CREATE TABLE IF NOT EXISTS program_document_requirements (
          program_id INTEGER NOT NULL REFERENCES programs(id) ON DELETE CASCADE,
          requirement_id INTEGER NOT NULL REFERENCES document_requirements(id) ON DELETE CASCADE,
          is_required INTEGER NOT NULL DEFAULT 1,
          PRIMARY KEY (program_id, requirement_id)
        );
        CREATE TABLE IF NOT EXISTS document_reviews (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
          action TEXT NOT NULL,
          from_status TEXT,
          to_status TEXT,
          comment TEXT,
          actor_id INTEGER REFERENCES users(id),
          actor_role TEXT,
          created_at TEXT DEFAULT (datetime('now'))
        );
        CREATE INDEX IF NOT EXISTS document_reviews_doc ON document_reviews(document_id, id);
      `);
      ensureColumn(db, "documents", "requirement_id", "INTEGER REFERENCES document_requirements(id)");
      ensureColumn(db, "documents", "mime_type", "TEXT");
      ensureColumn(db, "documents", "size_bytes", "INTEGER");
      ensureColumn(db, "documents", "reviewed_by", "INTEGER REFERENCES users(id)");
      ensureColumn(db, "documents", "reviewed_at", "TEXT");
      ensureColumn(db, "documents", "updated_at", "TEXT");
      ensureColumn(db, "documents", "version", "INTEGER NOT NULL DEFAULT 1");
      ensureColumn(db, "documents", "is_current", "INTEGER NOT NULL DEFAULT 1");
      db.exec("CREATE INDEX IF NOT EXISTS documents_app ON documents(application_id, requirement_id)");

      const ins = db.prepare("INSERT OR IGNORE INTO document_requirements (code, name, description, is_required, sort_order) VALUES (?, ?, ?, ?, ?)");
      for (const r of DOCUMENT_REQUIREMENTS) ins.run(r.code, r.name, r.description, r.is_required, r.sort_order);
      const reqId = (code) => db.prepare("SELECT id FROM document_requirements WHERE code = ?").get(code).id;
      const matchRequirement = (docType) => {
        const hit = DOCUMENT_REQUIREMENTS.find((r) => r.match && r.match.test(docType || ""));
        return hit ? reqId(hit.code) : null;
      };

      // Link legacy documents to the new checklist; unmatched ones stay visible as "other".
      const docs = db.prepare("SELECT id, doc_type FROM documents WHERE requirement_id IS NULL").all();
      for (const d of docs) {
        db.prepare("UPDATE documents SET requirement_id = ? WHERE id = ?").run(matchRequirement(d.doc_type) || reqId("other"), d.id);
      }
      db.prepare("UPDATE documents SET status = 'under_review' WHERE status = 'pending'").run();
      db.prepare("UPDATE documents SET updated_at = uploaded_at WHERE updated_at IS NULL").run();

      // Only the newest file per requirement counts as current; older ones remain as history.
      db.exec(`
        UPDATE documents SET is_current = 0 WHERE id NOT IN (
          SELECT MAX(id) FROM documents GROUP BY application_id, requirement_id
        ) AND requirement_id <> (SELECT id FROM document_requirements WHERE code = 'other');
      `);
      db.prepare("INSERT INTO document_reviews (document_id, action, to_status, comment, actor_role) SELECT id, 'migrated', status, reviewer_comment, 'system' FROM documents").run();
    },
  },
  {
    id: "005_notifications_content_audit",
    up(db) {
      ensureColumn(db, "notifications", "type", "TEXT NOT NULL DEFAULT 'info'");
      ensureColumn(db, "notifications", "title", "TEXT");
      ensureColumn(db, "notifications", "link", "TEXT");
      ensureColumn(db, "notifications", "dedupe_key", "TEXT");
      db.exec("CREATE UNIQUE INDEX IF NOT EXISTS notifications_dedupe ON notifications(user_id, dedupe_key) WHERE dedupe_key IS NOT NULL");
      db.exec("CREATE INDEX IF NOT EXISTS notifications_user ON notifications(user_id, is_read)");

      ensureColumn(db, "faq", "category", "TEXT");
      ensureColumn(db, "faq", "sort_order", "INTEGER NOT NULL DEFAULT 0");
      ensureColumn(db, "faq", "is_published", "INTEGER NOT NULL DEFAULT 1");
      ensureColumn(db, "faq", "updated_at", "TEXT");
      ensureColumn(db, "deadlines", "description", "TEXT");
      ensureColumn(db, "deadlines", "kind", "TEXT NOT NULL DEFAULT 'general'");
      ensureColumn(db, "deadlines", "admission_year", "INTEGER");
      ensureColumn(db, "deadlines", "is_active", "INTEGER NOT NULL DEFAULT 1");
      ensureColumn(db, "deadlines", "verified", "INTEGER NOT NULL DEFAULT 0");

      db.exec(`
        CREATE TABLE IF NOT EXISTS announcements (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          title TEXT NOT NULL,
          body TEXT NOT NULL,
          created_by INTEGER REFERENCES users(id),
          created_at TEXT DEFAULT (datetime('now'))
        );
        CREATE TABLE IF NOT EXISTS audit_log (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          actor_id INTEGER REFERENCES users(id),
          actor_role TEXT,
          action TEXT NOT NULL,
          entity TEXT,
          entity_id INTEGER,
          details TEXT,
          ip TEXT,
          created_at TEXT DEFAULT (datetime('now'))
        );
        CREATE INDEX IF NOT EXISTS audit_log_created ON audit_log(id DESC);
        CREATE TABLE IF NOT EXISTS password_resets (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
          requested_login TEXT,
          token_hash TEXT UNIQUE,
          status TEXT NOT NULL DEFAULT 'requested',
          expires_at TEXT,
          created_by INTEGER REFERENCES users(id),
          used_at TEXT,
          created_at TEXT DEFAULT (datetime('now'))
        );
      `);

      // Replace the old multi-university FAQ answer only if it was never edited.
      db.prepare("UPDATE faq SET answer = ? WHERE question = 'Where do I bring the original documents?' AND answer LIKE 'Open Documents%university you confirmed.'").run(
        "Open Documents → 'Where to submit original documents'. It shows the SDU admissions office address and working hours set by the administrator."
      );
      db.prepare("UPDATE faq SET answer = ? WHERE question = 'How do I get a dormitory room?' AND answer LIKE 'After your grant is confirmed%'").run(
        "Open Dormitory in your dashboard and submit a request. The housing office reviews requests and the status is shown there. A request does not guarantee a place."
      );
      const insFaq = db.prepare("INSERT INTO faq (question, answer, category) SELECT ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM faq WHERE question = ?)");
      for (const f of FAQ) insFaq.run(f.question, f.answer, f.category, f.question);
    },
  },
  {
    // Round 2: official SDU program data, published thresholds kept apart from historical values,
    // deadlines with "to be announced" support. Nothing is deleted: wrong codes are corrected in place,
    // the UNT-entry deadline is deactivated, and the deadlines table is rebuilt only to make
    // due_date optional (every row and id is copied).
    id: "006_official_thresholds_and_deadlines",
    up(db) {
      // --- programs ---
      ensureColumn(db, "programs", "official_name_ru", "TEXT");
      ensureColumn(db, "programs", "official_url", "TEXT");
      ensureColumn(db, "programs", "entrance_exam", "TEXT");

      // --- rules: published minimums + provenance ---
      ensureColumn(db, "program_admission_rules", "grant_min_score", "INTEGER");
      ensureColumn(db, "program_admission_rules", "data_status", "TEXT NOT NULL DEFAULT 'needs_verification'");
      ensureColumn(db, "program_admission_rules", "source_url", "TEXT");
      ensureColumn(db, "program_admission_rules", "verified_at", "TEXT");
      ensureColumn(db, "program_admission_rules", "entrance_exam", "TEXT");
      ensureColumn(db, "program_admission_rules", "combination_note", "TEXT");
      db.prepare("UPDATE program_admission_rules SET data_status = CASE WHEN verified = 1 THEN 'verified' ELSE 'needs_verification' END").run();

      // Published values whose year is not stated or not the current one live here, never in the rule.
      db.exec(`
        CREATE TABLE IF NOT EXISTS program_threshold_history (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          program_id INTEGER NOT NULL REFERENCES programs(id) ON DELETE CASCADE,
          kind TEXT NOT NULL DEFAULT 'published_minimum',
          year INTEGER,
          grant_min_score INTEGER,
          paid_min_score INTEGER,
          source_url TEXT,
          source_quote TEXT,
          retrieved_at TEXT,
          note TEXT,
          created_at TEXT DEFAULT (datetime('now'))
        );
        CREATE INDEX IF NOT EXISTS pth_program ON program_threshold_history(program_id, id);
      `);

      // --- correct program codes that differ from the official list ---
      for (const [from, to] of OFFICIAL.CODE_FIXES) {
        const exists = db.prepare("SELECT 1 FROM programs WHERE code = ?").get(to);
        if (!exists) db.prepare("UPDATE programs SET code = ? WHERE code = ?").run(to, from);
      }

      const subjectId = (code) => db.prepare("SELECT id FROM unt_subjects WHERE code = ?").get(code)?.id;
      const comboFor = (key) => {
        const [a, b] = key.split("+");
        const s1 = subjectId(a);
        const s2 = subjectId(b);
        if (!s1 || !s2) return null;
        let row = db.prepare("SELECT id FROM subject_combinations WHERE subject1_id = ? AND subject2_id = ?").get(s1, s2);
        if (!row) row = { id: db.prepare("INSERT INTO subject_combinations (subject1_id, subject2_id, notes) VALUES (?, ?, ?)").run(s1, s2, null).lastInsertRowid };
        db.prepare("UPDATE subject_combinations SET is_active = 1 WHERE id = ?").run(row.id);
        return row.id;
      };
      const facultyId = (code) => db.prepare("SELECT id FROM faculties WHERE code = ?").get(code)?.id || null;
      const year = db.prepare("SELECT current_admission_year y FROM settings WHERE id = 1").get().y;
      const legacyDocs = JSON.stringify(["ID Card", "UNT Certificate", "3x4 Photo"]);
      const placeholderNote = "Placeholder minimum for demonstration only. Not an official SDU or Ministry threshold.";

      for (const p of OFFICIAL.PROGRAMS) {
        let row = db.prepare("SELECT id FROM programs WHERE code = ?").get(p.code);
        if (!row) {
          const info = db
            .prepare("INSERT INTO programs (university, program_name, required_documents, code, faculty_id, study_formats, duration_years) VALUES (?, ?, ?, ?, ?, '[\"Full-time\"]', ?)")
            .run(SDU.fullName, p.name, legacyDocs, p.code, facultyId(p.faculty), p.duration || 4);
          row = { id: info.lastInsertRowid };
        }
        db.prepare(
          `UPDATE programs SET official_name_ru = ?, official_url = ?, entrance_exam = ?, faculty_id = COALESCE(faculty_id, ?),
             notes = CASE WHEN notes LIKE 'Program code%' OR notes LIKE 'Faculty mapping%' OR notes LIKE 'Journalism programs%' OR notes IS NULL THEN ? ELSE notes END,
             updated_at = datetime('now') WHERE id = ?`
        ).run(p.name_ru, p.url, p.exam || null, facultyId(p.faculty), `Name, code and subject combination checked on sdu.edu.kz on ${OFFICIAL.RETRIEVED}.`, row.id);

        // Subject combination: replace the illustrative links with the officially listed one.
        if (p.combination) {
          const combo = comboFor(p.combination);
          if (combo) {
            db.prepare("DELETE FROM program_combinations WHERE program_id = ?").run(row.id);
            db.prepare("INSERT OR IGNORE INTO program_combinations (program_id, combination_id) VALUES (?, ?)").run(row.id, combo);
          }
        } else if (p.exam) {
          db.prepare("DELETE FROM program_combinations WHERE program_id = ?").run(row.id);
        }

        // Published thresholds without a confirmed admission year go to history.
        if (Number.isInteger(p.grant) || Number.isInteger(p.paid)) {
          const dup = db.prepare("SELECT 1 FROM program_threshold_history WHERE program_id = ? AND source_url = ? AND IFNULL(grant_min_score, -1) = IFNULL(?, -1) AND IFNULL(paid_min_score, -1) = IFNULL(?, -1)").get(row.id, p.url, p.grant ?? null, p.paid ?? null);
          if (!dup) {
            db.prepare(
              `INSERT INTO program_threshold_history (program_id, kind, year, grant_min_score, paid_min_score, source_url, source_quote, retrieved_at, note)
               VALUES (?, 'published_minimum', ?, ?, ?, ?, ?, ?, ?)`
            ).run(row.id, p.year || null, p.grant ?? null, p.paid ?? null, p.url, p.quote || null, OFFICIAL.RETRIEVED, p.year ? null : "The program page does not state which admission year this value applies to.");
          }
        }

        // The rule for the current admission year: never filled with values that are not confirmed for it.
        const status = Number.isInteger(p.grant) || Number.isInteger(p.paid) ? "needs_verification" : "missing";
        const combinationNote = p.combination_label || null;
        const existing = db.prepare("SELECT * FROM program_admission_rules WHERE program_id = ? AND admission_year = ?").get(row.id, year);
        if (!existing) {
          db.prepare(
            `INSERT INTO program_admission_rules (program_id, admission_year, paid_available, verified, data_status, source_url, entrance_exam, combination_note, source_note)
             VALUES (?, ?, 1, 0, ?, ?, ?, ?, ?)`
          ).run(row.id, year, status, p.url, p.exam || null, combinationNote, `Official ${year} thresholds not published yet (checked ${OFFICIAL.RETRIEVED}). See the threshold history for the latest published values.`);
        } else if (!existing.updated_by && existing.source_note === placeholderNote) {
          // Untouched demo rule: drop the invented placeholder minimum.
          db.prepare(
            `UPDATE program_admission_rules SET min_total_score = NULL, data_status = ?, source_url = ?, entrance_exam = ?, combination_note = ?, source_note = ?,
               updated_at = datetime('now') WHERE id = ?`
          ).run(status, p.url, p.exam || null, combinationNote, `Official ${year} thresholds not published yet (checked ${OFFICIAL.RETRIEVED}). The earlier placeholder minimum (${existing.min_total_score}) was removed. See the threshold history for the latest published values.`, existing.id);
        } else {
          // Edited by an administrator: keep their values, only add provenance that is missing.
          db.prepare("UPDATE program_admission_rules SET source_url = COALESCE(source_url, ?), entrance_exam = COALESCE(entrance_exam, ?), combination_note = COALESCE(combination_note, ?) WHERE id = ?").run(p.url, p.exam || null, combinationNote, existing.id);
        }
      }
      db.prepare("UPDATE programs SET data_verified = 0 WHERE data_verified IS NULL").run();

      // --- deadlines: optional due date, status, source ---
      const cols = columns(db, "deadlines");
      const notNull = db.prepare("PRAGMA table_info(deadlines)").all().find((c) => c.name === "due_date")?.notnull;
      if (notNull) {
        const keep = cols.join(", ");
        db.exec(`
          CREATE TABLE deadlines_v6 (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            title TEXT NOT NULL,
            due_date TEXT,
            program_id INTEGER REFERENCES programs(id),
            description TEXT,
            kind TEXT NOT NULL DEFAULT 'general',
            admission_year INTEGER,
            is_active INTEGER NOT NULL DEFAULT 1,
            verified INTEGER NOT NULL DEFAULT 0
          );
          INSERT INTO deadlines_v6 (${keep}) SELECT ${keep} FROM deadlines;
          DROP TABLE deadlines;
          ALTER TABLE deadlines_v6 RENAME TO deadlines;
        `);
      }
      ensureColumn(db, "deadlines", "start_date", "TEXT");
      ensureColumn(db, "deadlines", "status", "TEXT NOT NULL DEFAULT 'unverified'");
      ensureColumn(db, "deadlines", "source_url", "TEXT");
      ensureColumn(db, "deadlines", "applicant_group", "TEXT");
      ensureColumn(db, "deadlines", "previous_due_date", "TEXT");
      ensureColumn(db, "deadlines", "sort_order", "INTEGER NOT NULL DEFAULT 0");
      db.prepare("UPDATE deadlines SET status = CASE WHEN verified = 1 AND due_date IS NOT NULL THEN 'confirmed' ELSE 'unverified' END").run();

      const demo = "Demo date for testing. Replace with the official date in Admin → Deadlines.";
      // The separate UNT-entry deadline is no longer used. Kept (inactive) for history.
      db.prepare("UPDATE deadlines SET is_active = 0, description = COALESCE(description, '') || ' [Deactivated: UNT results are entered as part of the application, there is no separate UNT-entry deadline.]' WHERE kind = 'unt' AND is_active = 1 AND verified = 0").run();
      // Invented demo dates for official milestones become "To be announced"; the old value is kept in previous_due_date.
      db.prepare(
        `UPDATE deadlines SET previous_due_date = due_date, due_date = NULL, status = 'tba', title = REPLACE(title, ' (demo date)', ''),
           description = ? WHERE description = ? AND kind IN ('submission', 'general') AND verified = 0`
      ).run("Official date to be announced by SDU. Check the admissions page for updates.", demo);
      // Platform-internal deadlines (document upload, program choice) keep their date but are clearly unverified.
      db.prepare("UPDATE deadlines SET title = REPLACE(title, ' (demo date)', ''), description = ?, applicant_group = 'All applicants' WHERE description = ? AND verified = 0")
        .run("Platform deadline set by the administrator. Not an official SDU date until it is confirmed.", demo);

      // FAQ answers that described the old rule set (only if never edited).
      db.prepare("UPDATE faq SET answer = ? WHERE question = 'Why can''t I see some programs?' AND answer LIKE 'Programs are filtered by your UNT profile-subject combination and the configured minimum score.%'").run(
        "Programs are filtered by your UNT profile-subject combination. Tick “Show unavailable programs” to see every program with the reason it does not match, its published thresholds and any entrance exam."
      );
      db.prepare("UPDATE faq SET answer = ? WHERE question = 'Does a high UNT score guarantee a grant?' AND answer LIKE 'No. The platform only gives a preliminary assessment%'").run(
        "No. Each program publishes a minimum (threshold) score for grant and paid places, but meeting it only lets you take part in the competition. State grants are awarded competitively by score ranking and quota, and only the official decision is final."
      );

      // Official milestones with no published date yet.
      const ins = db.prepare(
        `INSERT INTO deadlines (title, description, kind, admission_year, status, source_url, applicant_group, start_date, due_date, verified, sort_order)
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM deadlines WHERE title = ? AND admission_year = ?)`
      );
      for (const d of OFFICIAL.DEADLINES) {
        const confirmed = d.status === "confirmed" && d.due_date;
        ins.run(d.title, d.description, d.kind, year, confirmed ? "confirmed" : d.status, d.source_url, d.applicant_group, d.start_date || null, confirmed ? d.due_date : null, confirmed ? 1 : 0, d.sort_order || 0, d.title, year);
      }
    },
  },
  {
    // Round 3: month-level planning estimates for the 2027 cycle. Only milestones that are still the
    // untouched "to be announced" rows from 006 are changed; anything an administrator edited is left
    // alone. Retired milestones and the demo-dated platform deadlines are deactivated, never deleted.
    id: "007_deadline_estimates",
    up(db) {
      ensureColumn(db, "deadlines", "estimated_period", "TEXT");
      const y = OFFICIAL.ESTIMATE_YEAR;
      const untouched = "admission_year = ? AND status = 'tba' AND due_date IS NULL AND verified = 0";
      const retire = db.prepare(`UPDATE deadlines SET is_active = 0 WHERE title = ? AND is_active = 1 AND ${untouched}`);
      for (const title of OFFICIAL.RETIRED_MILESTONES) retire.run(title, y);
      // Demo platform dates with an invented day (set in 006 as "not an official SDU date"); the
      // "Application submission and document upload" estimate covers document upload instead.
      db.prepare(
        "UPDATE deadlines SET is_active = 0 WHERE kind IN ('documents', 'program') AND admission_year = ? AND verified = 0 AND is_active = 1 AND description = ?"
      ).run(y, "Platform deadline set by the administrator. Not an official SDU date until it is confirmed.");
      const update = db.prepare(
        `UPDATE deadlines SET title = @title, kind = @kind, estimated_period = @estimated_period, applicant_group = @applicant_group, description = @description,
           sort_order = @sort_order, status = 'estimated' WHERE title = @from AND ${untouched.replace("?", "@year")}`
      );
      const insert = db.prepare(
        `INSERT INTO deadlines (title, description, kind, admission_year, status, estimated_period, applicant_group, verified, sort_order, source_url)
         SELECT @title, @description, @kind, @year, 'estimated', @estimated_period, @applicant_group, 0, @sort_order, @source_url
         WHERE NOT EXISTS (SELECT 1 FROM deadlines WHERE title = @title AND admission_year = @year)`
      );
      for (const e of OFFICIAL.ESTIMATES) {
        const row = { ...e, year: y, source_url: OFFICIAL.ADMISSION_URL };
        if (e.from && update.run(row).changes) continue;
        // The milestone was edited or never existed: add the estimate only if this year has no such card.
        if (!e.from) insert.run(row);
      }
    },
  },
  {
    // Round 4: exact demo dates in ascending order for the 2027 calendar, plus each applicant's own
    // "done" marks on deadlines. Only untouched estimate rows from 007 get a date (status stays
    // "unverified": these are not official SDU dates). Nothing is deleted.
    id: "008_deadline_dates_and_marks",
    up(db) {
      db.exec(`CREATE TABLE IF NOT EXISTS deadline_marks (
        user_id INTEGER NOT NULL REFERENCES users(id),
        deadline_id INTEGER NOT NULL REFERENCES deadlines(id),
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (user_id, deadline_id)
      )`);
      const y = OFFICIAL.ESTIMATE_YEAR;
      const date = db.prepare(
        `UPDATE deadlines SET start_date = @start_date, due_date = @due_date, status = 'unverified', verified = 0, estimated_period = NULL
         WHERE title = @title AND admission_year = @year AND status = 'estimated' AND due_date IS NULL`
      );
      const insert = db.prepare(
        `INSERT INTO deadlines (title, description, kind, admission_year, status, applicant_group, start_date, due_date, verified, sort_order)
         SELECT @title, @description, @kind, @year, 'unverified', @applicant_group, @start_date, @due_date, 0, @sort_order
         WHERE NOT EXISTS (SELECT 1 FROM deadlines WHERE title = @title AND admission_year = @year)`
      );
      for (const d of OFFICIAL.DEMO_DATES) {
        const row = { description: null, kind: "general", applicant_group: null, sort_order: 0, ...d, year: y };
        if (d.kind) insert.run(row);
        else date.run(row);
      }
    },
  },
  {
    // Round 8: file names of uploads with non-Latin characters (e.g. Cyrillic) were stored
    // mis-decoded ("Ð¿Ð°Ñ…"). Restores the original names; files, statuses and every other value stay as they are.
    id: "009_repair_upload_file_names",
    up(db) {
      const rows = db.prepare("SELECT id, file_name FROM documents WHERE file_name IS NOT NULL").all();
      const update = db.prepare("UPDATE documents SET file_name = ? WHERE id = ?");
      let fixed = 0;
      for (const row of rows) {
        const name = repairMojibake(row.file_name);
        if (name !== row.file_name) {
          update.run(name, row.id);
          fixed += 1;
        }
      }
      if (fixed) console.log(`[migrations] restored ${fixed} upload file name(s)`);
    },
  },
  {
    // Round 9: profile photo. The file lives in the private upload folder; only its stored name is kept here.
    id: "010_user_avatar",
    up(db) {
      ensureColumn(db, "users", "avatar_file", "TEXT");
      ensureColumn(db, "users", "avatar_updated_at", "TEXT");
    },
  },
  {
    // Round 10: 6B03205 Multimedia and AI Journalism had no UNT subject pair (SDU lists only a creative exam),
    // so every pair could choose it. It now accepts one pair, Kazakh Language + Kazakh Literature, chosen by
    // the project owner; the creative exam stays an extra requirement. Admins can change the pair in
    // Admin -> Programs. Programs that already have a pair are not touched.
    id: "011_journalism_subject_pair",
    up(db) {
      const program = db.prepare("SELECT id FROM programs WHERE code = '6B03205'").get();
      if (!program) return;
      if (db.prepare("SELECT 1 FROM program_combinations WHERE program_id = ?").get(program.id)) return;
      const subject = (code) => db.prepare("SELECT id FROM unt_subjects WHERE code = ?").get(code)?.id;
      const s1 = subject("KZL");
      const s2 = subject("KZLIT");
      if (!s1 || !s2) return;
      let combo = db.prepare("SELECT id FROM subject_combinations WHERE subject1_id = ? AND subject2_id = ?").get(s1, s2)?.id;
      if (!combo) combo = db.prepare("INSERT INTO subject_combinations (subject1_id, subject2_id, notes) VALUES (?, ?, ?)").run(s1, s2, "Added for 6B03205").lastInsertRowid;
      db.prepare("INSERT OR IGNORE INTO program_combinations (program_id, combination_id) VALUES (?, ?)").run(program.id, combo);
      db.prepare("UPDATE programs SET notes = ?, updated_at = datetime('now') WHERE id = ?").run(
        "SDU lists only a creative entrance exam for this program. The UNT subject pair (Kazakh Language + Kazakh Literature) was set on this platform; change it here if SDU publishes another one.",
        program.id
      );
    },
  },
  {
    // Round 10: result of the optional AI document check, stored next to each uploaded file.
    id: "012_document_ai_check",
    up(db) {
      ensureColumn(db, "documents", "ai_status", "TEXT");
      ensureColumn(db, "documents", "ai_reason", "TEXT");
      ensureColumn(db, "documents", "ai_detected", "TEXT");
      ensureColumn(db, "documents", "ai_overridden", "INTEGER NOT NULL DEFAULT 0");
      ensureColumn(db, "documents", "ai_model", "TEXT");
      ensureColumn(db, "documents", "ai_checked_at", "TEXT");
    },
  },
  {
    // Round 10: password reset by a 6-digit emailed code; counts wrong tries so a code cannot be guessed.
    id: "013_password_reset_code_attempts",
    up(db) {
      ensureColumn(db, "password_resets", "attempts", "INTEGER NOT NULL DEFAULT 0");
    },
  },
  {
    // Round 12: one row per signed-in device (so a user can see and end sessions), and email changes
    // that wait for a code sent to the new address. Only new empty tables; nothing existing changes.
    id: "014_sessions_and_email_change",
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS user_sessions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          sid TEXT NOT NULL UNIQUE,
          user_agent TEXT,
          ip TEXT,
          created_at TEXT DEFAULT (datetime('now')),
          last_seen_at TEXT DEFAULT (datetime('now')),
          expires_at TEXT,
          revoked_at TEXT
        );
        CREATE INDEX IF NOT EXISTS user_sessions_user ON user_sessions(user_id);
        CREATE TABLE IF NOT EXISTS email_changes (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          new_email TEXT NOT NULL,
          code_hash TEXT NOT NULL,
          attempts INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL DEFAULT 'pending',
          expires_at TEXT NOT NULL,
          created_at TEXT DEFAULT (datetime('now')),
          confirmed_at TEXT
        );
        CREATE INDEX IF NOT EXISTS email_changes_user ON email_changes(user_id);
      `);
    },
  },
  {
    // Round 14: notifications can also go out by email. Each notification remembers its category and whether
    // its email was sent, skipped (turned off / no SMTP) or failed. Old notifications get no category and are
    // never emailed. Only new columns; existing rows keep their values.
    id: "015_notification_email",
    up(db) {
      ensureColumn(db, "notifications", "category", "TEXT");
      ensureColumn(db, "notifications", "email_status", "TEXT");
      ensureColumn(db, "notifications", "email_attempts", "INTEGER NOT NULL DEFAULT 0");
      ensureColumn(db, "notifications", "emailed_at", "TEXT");
    },
  },
  {
    // Round 14: automatic document decisions and a searchable FAQ. New columns and one new table only.
    // documents.sha256 lets the upload check spot a file uploaded twice (filled for new uploads; older files
    // are hashed on demand). ai_auto_decided marks a document the AI approved; an officer decision clears it.
    // The new FAQ entries describe how this platform works, not SDU admission rules.
    id: "016_ai_decisions_faq_search",
    up(db) {
      ensureColumn(db, "settings", "ai_auto_approve", "INTEGER NOT NULL DEFAULT 1");
      ensureColumn(db, "documents", "sha256", "TEXT");
      ensureColumn(db, "documents", "ai_auto_decided", "INTEGER NOT NULL DEFAULT 0");
      ensureColumn(db, "faq", "view_count", "INTEGER NOT NULL DEFAULT 0");
      ensureColumn(db, "faq", "helpful_yes", "INTEGER NOT NULL DEFAULT 0");
      ensureColumn(db, "faq", "helpful_no", "INTEGER NOT NULL DEFAULT 0");
      db.exec(`
        CREATE TABLE IF NOT EXISTS faq_searches (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          query TEXT NOT NULL,
          result_count INTEGER NOT NULL DEFAULT 0,
          created_at TEXT DEFAULT (datetime('now'))
        );
        CREATE INDEX IF NOT EXISTS faq_searches_created ON faq_searches(created_at);
      `);
      const next = db.prepare("SELECT COALESCE(MAX(sort_order), 0) m FROM faq").get().m;
      const insFaq = db.prepare("INSERT INTO faq (question, answer, category, sort_order) SELECT ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM faq WHERE question = ?)");
      require("./catalog").PLATFORM_FAQ.forEach((f, i) => insFaq.run(f.question, f.answer, f.category, next + i + 1, f.question));
    },
  },
  {
    // More FAQ answers about using the platform; existing questions (and any the office edited) are kept.
    id: "017_more_faq",
    up(db) {
      const next = db.prepare("SELECT COALESCE(MAX(sort_order), 0) m FROM faq").get().m;
      const insFaq = db.prepare("INSERT INTO faq (question, answer, category, sort_order) SELECT ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM faq WHERE question = ?)");
      require("./catalog").MORE_FAQ.forEach((f, i) => insFaq.run(f.question, f.answer, f.category, next + i + 1, f.question));
    },
  },  {
    // One review step instead of "Eligibility review" + "Awaiting final decision": the FAQ answer about
    // statuses is updated, but only if the admissions office has not edited it.
    id: "018_single_review_step",
    up(db) {
      const { OLD_STATUS_ANSWER, MORE_FAQ } = require("./catalog");
      const entry = MORE_FAQ.find((f) => f.question === "What do the application statuses mean?");
      db.prepare("UPDATE faq SET answer = ? WHERE question = ? AND answer = ?").run(entry.answer, entry.question, OLD_STATUS_ANSWER);
    },
  },
  {
    // Sprint 6: many more FAQ answers for the AI assistant, and the answers that described the removed
    // Eligibility page / "show unavailable programs" box are updated (only if the office has not edited them).
    id: "019_sprint6_faq",
    up(db) {
      const { SPRINT6_FAQ, SPRINT6_UPDATES } = require("./faq-sprint6");
      const { FAQ, PLATFORM_FAQ, MORE_FAQ } = require("./catalog");
      const original = new Map([...(FAQ || []), ...(PLATFORM_FAQ || []), ...(MORE_FAQ || [])].map((f) => [f.question, f.answer]));
      for (const u of SPRINT6_UPDATES) {
        const row = db.prepare("SELECT id, answer FROM faq WHERE question = ?").get(u.question);
        // Answers written before the Submit & track page was merged into Faculty & program (020) also count as unedited.
        const known = [original.get(u.question), ...(u.previous || [])].filter(Boolean).flatMap((a) => [a, a.replaceAll("Faculty & program", "Submit & track")]);
        if (!row || (known.length && !known.includes(row.answer))) continue; // edited by the office
        db.prepare("UPDATE faq SET question = ?, answer = ?, updated_at = datetime('now') WHERE id = ?").run(u.newQuestion || u.question, u.answer, row.id);
      }
      const next = db.prepare("SELECT COALESCE(MAX(sort_order), 0) m FROM faq").get().m;
      const insFaq = db.prepare("INSERT INTO faq (question, answer, category, sort_order) SELECT ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM faq WHERE question = ?)");
      SPRINT6_FAQ.forEach((f, i) => insFaq.run(f.question, f.answer, f.category, next + i + 1, f.question));
    },
  },
  {
    // The Submit & track page was merged into Faculty & program: FAQ answers and old notification links point there now.
    id: "020_submit_on_faculty_page",
    up(db) {
      const pairs = [
        ["Open Submit & track and press Print summary.", "Open Faculty & program and press the printer button next to Submit."],
        ["The Submit & track page lists exactly what:", 'On the Faculty & program page, press "Submit · steps left" to see exactly what:'],
        ["Until then the Submit & track page lists what is still missing.", 'Until then the Faculty & program page shows what is still missing ("Submit · steps left").'],
        ["Submit & track", "Faculty & program"],
      ];
      const upd = db.prepare("UPDATE faq SET question = REPLACE(question, ?, ?), answer = REPLACE(answer, ?, ?) WHERE question LIKE '%Submit & track%' OR answer LIKE '%Submit & track%'");
      for (const [from, to] of pairs) upd.run(from, to, from, to);
      const cols = db.prepare("PRAGMA table_info(notifications)").all().map((c) => c.name);
      if (cols.includes("link")) db.prepare("UPDATE notifications SET link = REPLACE(link, '#/application', '#/faculty') WHERE link LIKE '%#/application'").run();
    },
  },
  {
    // Round 17: account lockout after repeated wrong passwords (US2) and the grant-results registry checked
    // at registration (US1). Existing applicants are copied into the registry so their records stay valid.
    id: "021_lockout_and_grant_registry",
    up(db) {
      ensureColumn(db, "users", "failed_logins", "INTEGER NOT NULL DEFAULT 0");
      ensureColumn(db, "users", "locked_until", "TEXT");
      ensureColumn(db, "settings", "require_grant_record", "INTEGER NOT NULL DEFAULT 1");
      db.exec(`CREATE TABLE IF NOT EXISTS grant_registry (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        iin TEXT NOT NULL UNIQUE,
        last_name TEXT,
        first_name TEXT,
        funding TEXT NOT NULL DEFAULT 'grant',
        note TEXT,
        created_at TEXT DEFAULT (datetime('now')),
        created_by INTEGER
      )`);
      db.prepare(
        `INSERT OR IGNORE INTO grant_registry (iin, last_name, first_name, note)
         SELECT iin, last_name, first_name, 'Imported from existing accounts' FROM users WHERE role = 'applicant' AND iin IS NOT NULL`
      ).run();
    },
  },
  {
    // Round 18: the grant-results registry was removed at the user's request. Migration 021 stays as it is
    // (append-only); this one drops the registry table and its settings switch. The lockout columns stay.
    id: "022_remove_grant_registry",
    up(db) {
      db.exec("DROP TABLE IF EXISTS grant_registry");
      const cols = db.prepare("PRAGMA table_info(settings)").all().map((c) => c.name);
      if (cols.includes("require_grant_record")) db.exec("ALTER TABLE settings DROP COLUMN require_grant_record");
    },
  },
  {
    // Round 19: each faculty has its own picture. The four SDU faculties keep the emblems they already showed;
    // the administrator can upload another picture (or one for a new faculty) on Admin -> Faculties.
    id: "023_faculty_image",
    up(db) {
      ensureColumn(db, "faculties", "image", "TEXT");
      const set = db.prepare("UPDATE faculties SET image = ? WHERE code = ? AND image IS NULL");
      for (const code of ["BS", "ENS", "EH", "LSS"]) set.run(`img/faculty-${code.toLowerCase()}.png`, code);
    },
  },
  {
    // Round 22 added the English placement test here. The test was removed in round 28, so on a new database this
    // step does nothing (migration 026 drops the tables wherever they were created).
    id: "024_english_placement",
    up() {},
  },
  {
    // Round 23 (English question bank and retakes). Removed with the English test in round 28.
    id: "025_english_bank_and_retake",
    up() {},
  },
  {
    // Round 28: the English placement test was removed at the owner's request. Its tables and the notifications
    // that pointed to the test page are deleted. The automatic backup before migrations keeps a copy.
    id: "026_remove_english_test",
    up(db) {
      db.exec("DROP TABLE IF EXISTS ept_attempts");
      db.exec("DROP TABLE IF EXISTS ept_questions");
      db.prepare("DELETE FROM notifications WHERE link LIKE '%#/english'").run();
    },
  },
];

function runMigrations(db, { backup } = {}) {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (id TEXT PRIMARY KEY, applied_at TEXT DEFAULT (datetime('now')))`);
  const applied = new Set(db.prepare("SELECT id FROM schema_migrations").all().map((r) => r.id));
  const pending = MIGRATIONS.filter((m) => !applied.has(m.id));
  if (!pending.length) return [];
  if (backup) backup(pending);
  // foreign_keys must be toggled outside a transaction; FK checks are re-verified after the run.
  db.pragma("foreign_keys = OFF");
  try {
    for (const m of pending) {
      db.transaction(() => {
        m.up(db);
        db.prepare("INSERT INTO schema_migrations (id) VALUES (?)").run(m.id);
      })();
    }
  } finally {
    db.pragma("foreign_keys = ON");
  }
  const problems = db.pragma("foreign_key_check");
  if (problems.length) console.warn(`[migrations] foreign_key_check reported ${problems.length} issue(s) in legacy data`, problems.slice(0, 5));
  return pending.map((m) => m.id);
}

module.exports = { runMigrations, splitFullName, MIGRATIONS, ensureColumn };
