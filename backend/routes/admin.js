// Administrator API: catalog, admission rules, documents checklist, deadlines, FAQ,
// announcements, settings, staff accounts, password-reset links and audit log.
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const express = require("express");
const bcrypt = require("bcryptjs");
const db = require("../db");
const workflow = require("../lib/workflow");
const { requireAuth, requireRole } = require("../middleware/auth");
const v = require("../lib/validators");
const multer = require("multer");
const facultyImages = require("../lib/faculty-images");

const router = express.Router();
router.use(requireAuth, requireRole("admin"));

const bool = (x) => (x === true || x === 1 || x === "1" || x === "true" || x === "on" ? 1 : 0);
const nullableBool = (x) => (x === null || x === undefined || x === "" ? null : bool(x));

function bad(res, errors, message = "Please fix the highlighted fields.") {
  return res.status(400).json({ error: message, errors });
}
function intField(errors, key, value, { min = 0, max = 1_000_000_000, required = false, label = key } = {}) {
  const n = v.toInt(value);
  if (n === null) {
    if (required) errors[key] = `${label} is required`;
    return null;
  }
  if (Number.isNaN(n) || n < min || n > max) {
    errors[key] = `${label} must be a whole number from ${min} to ${max}`;
    return null;
  }
  return n;
}

// Round 31 "quality" rules for catalog text. The admin pages are in English, so every text an admin types
// must use Latin letters (digits and punctuation are fine); limits are refused with a message, never cut.
const NON_LATIN = /[^\P{L}A-Za-z]/u; // any letter that is not A–Z
function textField(errors, key, value, { label = key, max = 1000, required = false, words = false } = {}) {
  const text = typeof value === "string" ? value.trim() : value == null ? "" : String(value).trim();
  if (!text) {
    if (required) errors[key] = `${label} is required`;
    return null;
  }
  if (text.length > max) errors[key] = `${label} can be at most ${max} characters`;
  else if (NON_LATIN.test(text)) errors[key] = `${label}: use English (Latin letters) only`;
  else if (words && (text.match(/[A-Za-z]/g) || []).length < 3) errors[key] = `${label} needs real words, not only numbers or symbols`;
  return text;
}

// ---------- Statistics ----------
// The Statistics page was removed (round 27). The admin menu only needs the Password resets badge: accounts
// still waiting for the admin (an open request for an existing account; a login with no account is not counted).
router.get("/badges", (req, res) => {
  res.json({
    passwordResetRequests: db.prepare("SELECT COUNT(DISTINCT user_id) c FROM password_resets WHERE user_id IS NOT NULL AND status IN ('requested','failed','locked')").get().c,
  });
});

// ---------- Settings ----------
router.get("/settings", async (req, res) => res.json({ ...db.getSettings(), ai_check: await require("../lib/doc-ai").info() }));

router.put("/settings", (req, res) => {
  const current = db.getSettings();
  const b = { ...current, ...(req.body || {}) };
  const errors = {};
  const total = intField(errors, "dorm_total_spots", b.dorm_total_spots, { min: 0, max: 100000, required: true, label: "Total dormitory places" });
  if (total !== null && total < current.dorm_taken_spots) errors.dorm_total_spots = `Total places cannot be lower than the ${current.dorm_taken_spots} already approved`;
  const year = intField(errors, "current_admission_year", b.current_admission_year, { min: 2020, max: 2100, required: true, label: "Admission year" });
  const maxMb = intField(errors, "max_upload_mb", b.max_upload_mb, { min: 1, max: 25, required: true, label: "Maximum upload size" });
  const remind = intField(errors, "deadline_reminder_days", b.deadline_reminder_days, { min: 0, max: 60, required: true, label: "Reminder days" });
  // The UNT total is fixed at 140 by the national test format, so it is no longer an editable setting.
  const untMax = 140;
  if (!v.cleanText(b.submission_address, 300)) errors.submission_address = "Address is required";
  else if (String(b.submission_address).trim().length > 300) errors.submission_address = "Address can be at most 300 characters";
  if (!v.cleanText(b.submission_hours, 200)) errors.submission_hours = "Working hours are required";
  if (b.contact_email && v.emailError(b.contact_email)) errors.contact_email = "Enter a valid email address";
  if (Object.keys(errors).length) return bad(res, errors);
  db.prepare(
    `UPDATE settings SET submission_address = ?, submission_hours = ?, dorm_total_spots = ?, current_admission_year = ?, applications_open = ?,
     max_upload_mb = ?, require_documents_before_unt = ?, allow_reupload_approved = ?, dorm_enabled = ?, deadline_reminder_days = ?, unt_max_score = ?,
     contact_email = ?, contact_phone = ?, eligibility_note = ?, ai_auto_approve = ?, updated_at = datetime('now') WHERE id = 1`
  ).run(
    v.cleanText(b.submission_address, 300),
    v.cleanText(b.submission_hours, 200),
    total,
    year,
    bool(b.applications_open),
    maxMb,
    bool(b.require_documents_before_unt),
    bool(b.allow_reupload_approved),
    bool(b.dorm_enabled),
    remind,
    untMax,
    v.cleanText(b.contact_email, 254) || null,
    v.cleanText(b.contact_phone, 40) || null,
    v.cleanText(b.eligibility_note, 2000) || null,
    bool(b.ai_auto_approve)
  );
  db.audit(req, "settings_updated", "settings", 1);
  res.json(db.getSettings());
});

// ---------- Faculties ----------
router.get("/faculties", (req, res) => {
  res.json(db.prepare("SELECT f.*, (SELECT COUNT(*) FROM programs p WHERE p.faculty_id = f.id) AS program_count FROM faculties f ORDER BY sort_order, name").all());
});

function facultyInput(body, res) {
  const errors = {};
  const code = v.cleanText(body.code, 20).toUpperCase();
  const name = v.cleanText(body.name, 150);
  if (!/^[A-Z]{2,10}$/.test(code)) errors.code = "Code: 2–10 English letters, no digits (e.g. ENS)";
  if (!name) errors.name = "Name is required";
  else if (name.length > 100) errors.name = "Name can be at most 100 characters";
  else if (!/^[A-Za-z][A-Za-z &'’,.()\-–]*$/.test(name) || name.replace(/[^A-Za-z]/g, "").length < 3) errors.name = "Name: English letters only, no digits (e.g. Business School)";
  textField(errors, "description", body.description, { label: "Description", max: 1000 });
  const sort = intField(errors, "sort_order", body.sort_order ?? 0, { min: 0, max: 1000, label: "Order" });
  if (Object.keys(errors).length) {
    bad(res, errors);
    return null;
  }
  return { code, name, description: v.cleanText(body.description, 1000) || null, sort_order: sort ?? 0, is_active: body.is_active === undefined ? 1 : bool(body.is_active) };
}

router.post("/faculties", (req, res) => {
  const f = facultyInput(req.body || {}, res);
  if (!f) return;
  if (db.prepare("SELECT 1 FROM faculties WHERE code = ?").get(f.code)) return bad(res, { code: "This code is already used" });
  const info = db.prepare("INSERT INTO faculties (code, name, description, sort_order, is_active) VALUES (@code, @name, @description, @sort_order, @is_active)").run(f);
  db.audit(req, "faculty_created", "faculty", info.lastInsertRowid, f);
  res.status(201).json({ id: info.lastInsertRowid });
});

router.put("/faculties/:id", (req, res) => {
  const id = v.toInt(req.params.id);
  if (!db.prepare("SELECT 1 FROM faculties WHERE id = ?").get(id)) return res.status(404).json({ error: "Faculty not found." });
  const f = facultyInput(req.body || {}, res);
  if (!f) return;
  if (db.prepare("SELECT 1 FROM faculties WHERE code = ? AND id <> ?").get(f.code, id)) return bad(res, { code: "This code is already used" });
  db.prepare("UPDATE faculties SET code = @code, name = @name, description = @description, sort_order = @sort_order, is_active = @is_active WHERE id = @id").run({ ...f, id });
  db.audit(req, "faculty_updated", "faculty", id, f);
  res.json({ ok: true });
});

router.delete("/faculties/:id", (req, res) => {
  const id = v.toInt(req.params.id);
  const used = db.prepare("SELECT (SELECT COUNT(*) FROM programs WHERE faculty_id = ?) + (SELECT COUNT(*) FROM applications WHERE faculty_id = ?) c").get(id, id).c;
  if (used) return res.status(409).json({ error: "This faculty still has programs or applications. Deactivate it instead of deleting it." });
  const row = db.prepare("SELECT image FROM faculties WHERE id = ?").get(id);
  const r = db.prepare("DELETE FROM faculties WHERE id = ?").run(id);
  if (!r.changes) return res.status(404).json({ error: "Faculty not found." });
  facultyImages.removeStored(row && row.image);
  db.audit(req, "faculty_deleted", "faculty", id);
  res.json({ ok: true });
});

// Faculty picture: JPG, PNG or WEBP up to 2 MB, shown on the applicant Faculty & program page.
router.put("/faculties/:id/image", (req, res) => {
  const id = v.toInt(req.params.id);
  const row = db.prepare("SELECT id, image FROM faculties WHERE id = ?").get(id);
  if (!row) return res.status(404).json({ error: "Faculty not found." });
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: facultyImages.MAX_BYTES, files: 1, fields: 0 } }).single("file");
  upload(req, res, (error) => {
    if (error) return res.status(error.code === "LIMIT_FILE_SIZE" ? 413 : 400).json({ error: error.code === "LIMIT_FILE_SIZE" ? "The picture must be 2 MB or smaller." : "The picture could not be processed." });
    if (!req.file) return res.status(400).json({ error: "Choose a picture to upload." });
    const type = facultyImages.typeOf(req.file.buffer);
    if (!type || req.file.buffer.length < 100) return res.status(400).json({ error: "Upload a JPG, PNG or WEBP image." });
    facultyImages.ensureDir();
    const name = `${id}-${crypto.randomUUID()}${type.ext}`;
    require("fs").writeFileSync(facultyImages.filePath(name), req.file.buffer, { flag: "wx", mode: 0o644 });
    const image = facultyImages.URL_PREFIX + name;
    db.prepare("UPDATE faculties SET image = ? WHERE id = ?").run(image, id);
    facultyImages.removeStored(row.image);
    db.audit(req, "faculty_image_updated", "faculty", id);
    res.json({ image });
  });
});

router.delete("/faculties/:id/image", (req, res) => {
  const id = v.toInt(req.params.id);
  const row = db.prepare("SELECT id, image FROM faculties WHERE id = ?").get(id);
  if (!row) return res.status(404).json({ error: "Faculty not found." });
  db.prepare("UPDATE faculties SET image = NULL WHERE id = ?").run(id);
  facultyImages.removeStored(row.image);
  db.audit(req, "faculty_image_removed", "faculty", id);
  res.json({ ok: true });
});

// ---------- UNT subjects & combinations ----------
router.get("/subjects", (req, res) => res.json(db.prepare("SELECT * FROM unt_subjects ORDER BY name").all()));

router.post("/subjects", (req, res) => {
  const code = v.cleanText(req.body?.code, 20).toUpperCase();
  const name = v.cleanText(req.body?.name, 100);
  const errors = {};
  if (!/^[A-Z0-9_-]{1,20}$/.test(code)) errors.code = "Code: 1–20 letters or digits";
  if (!name) errors.name = "Name is required";
  if (!errors.code && db.prepare("SELECT 1 FROM unt_subjects WHERE code = ?").get(code)) errors.code = "This code is already used";
  if (Object.keys(errors).length) return bad(res, errors);
  const info = db.prepare("INSERT INTO unt_subjects (code, name) VALUES (?, ?)").run(code, name);
  db.audit(req, "subject_created", "unt_subject", info.lastInsertRowid, { code, name });
  res.status(201).json({ id: info.lastInsertRowid });
});

router.put("/subjects/:id", (req, res) => {
  const id = v.toInt(req.params.id);
  const row = db.prepare("SELECT * FROM unt_subjects WHERE id = ?").get(id);
  if (!row) return res.status(404).json({ error: "Subject not found." });
  const name = v.cleanText(req.body?.name ?? row.name, 100);
  if (!name) return bad(res, { name: "Name is required" });
  db.prepare("UPDATE unt_subjects SET name = ?, is_active = ? WHERE id = ?").run(name, req.body?.is_active === undefined ? row.is_active : bool(req.body.is_active), id);
  db.audit(req, "subject_updated", "unt_subject", id, req.body);
  res.json({ ok: true });
});

router.get("/combinations", (req, res) => {
  const rows = workflow.combinationRows({ activeOnly: false });
  const usage = db.prepare("SELECT combination_id, COUNT(*) c FROM program_combinations GROUP BY combination_id").all();
  const applicants = db.prepare("SELECT combination_id, COUNT(*) c FROM unt_results WHERE combination_id IS NOT NULL GROUP BY combination_id").all();
  res.json(rows.map((r) => ({ ...r, program_count: usage.find((u) => u.combination_id === r.id)?.c || 0, applicant_count: applicants.find((u) => u.combination_id === r.id)?.c || 0 })));
});

router.post("/combinations", (req, res) => {
  const s1 = v.toInt(req.body?.subject1_id);
  const s2 = v.toInt(req.body?.subject2_id);
  const errors = {};
  if (!db.prepare("SELECT 1 FROM unt_subjects WHERE id = ?").get(s1)) errors.subject1_id = "Choose subject 1";
  if (!db.prepare("SELECT 1 FROM unt_subjects WHERE id = ?").get(s2)) errors.subject2_id = "Choose subject 2";
  if (!Object.keys(errors).length && s1 === s2) errors.subject2_id = "The two subjects must be different";
  if (!Object.keys(errors).length && db.prepare("SELECT 1 FROM subject_combinations WHERE subject1_id = ? AND subject2_id = ?").get(s1, s2)) errors.subject2_id = "This combination already exists";
  if (Object.keys(errors).length) return bad(res, errors);
  const info = db.prepare("INSERT INTO subject_combinations (subject1_id, subject2_id, verified, notes) VALUES (?, ?, ?, ?)").run(s1, s2, bool(req.body?.verified), v.cleanText(req.body?.notes, 500) || null);
  db.audit(req, "combination_created", "subject_combination", info.lastInsertRowid, { s1, s2 });
  res.status(201).json({ id: info.lastInsertRowid });
});

router.put("/combinations/:id", (req, res) => {
  const id = v.toInt(req.params.id);
  const row = db.prepare("SELECT * FROM subject_combinations WHERE id = ?").get(id);
  if (!row) return res.status(404).json({ error: "Combination not found." });
  const b = req.body || {};
  db.prepare("UPDATE subject_combinations SET is_active = ?, verified = ?, notes = ? WHERE id = ?").run(
    b.is_active === undefined ? row.is_active : bool(b.is_active),
    b.verified === undefined ? row.verified : bool(b.verified),
    b.notes === undefined ? row.notes : v.cleanText(b.notes, 500) || null,
    id
  );
  db.audit(req, "combination_updated", "subject_combination", id, b);
  res.json({ ok: true });
});

router.delete("/combinations/:id", (req, res) => {
  const id = v.toInt(req.params.id);
  if (db.prepare("SELECT 1 FROM unt_results WHERE combination_id = ?").get(id)) {
    return res.status(409).json({ error: "Applicants have already used this combination. Deactivate it instead of deleting it." });
  }
  const r = db.transaction(() => {
    db.prepare("DELETE FROM program_combinations WHERE combination_id = ?").run(id);
    return db.prepare("DELETE FROM subject_combinations WHERE id = ?").run(id);
  })();
  if (!r.changes) return res.status(404).json({ error: "Combination not found." });
  db.audit(req, "combination_deleted", "subject_combination", id);
  res.json({ ok: true });
});

// ---------- Programs & admission rules ----------
router.get("/programs", (req, res) => {
  const year = v.toInt(req.query.year) || db.getSettings().current_admission_year;
  const docLinks = db.prepare("SELECT program_id, requirement_id, is_required FROM program_document_requirements").all();
  res.json(
    workflow.programRows({ includeInactive: true, year }).map((p) => ({
      ...workflow.publicProgram(p),
      rule: p.rule,
      application_count: db.prepare("SELECT COUNT(*) c FROM applications WHERE program_id = ?").get(p.id).c,
      document_requirement_ids: docLinks.filter((l) => l.program_id === p.id).map((l) => l.requirement_id),
    }))
  );
});

function programInput(body, res, id) {
  const errors = {};
  const code = v.cleanText(body.code, 20).toUpperCase();
  const name = v.cleanText(body.name ?? body.program_name, 200);
  if (!/^(?=.*[A-Z])(?=.*\d)[0-9A-Z]{5,12}$/.test(code)) errors.code = "Program code: 5–12 characters mixing letters and digits, e.g. 6B06101";
  else if (db.prepare("SELECT 1 FROM programs WHERE code = ? AND id <> ?").get(code, id || 0)) errors.code = "Another program already uses this code";
  if (!name) errors.name = "Official program name is required";
  else textField(errors, "name", name, { label: "Official name", max: 150, words: true });
  textField(errors, "description", body.description, { label: "Description", max: 1000 });
  const facultyId = v.toInt(body.faculty_id);
  if (!db.prepare("SELECT 1 FROM faculties WHERE id = ?").get(facultyId)) errors.faculty_id = "Choose a faculty";
  const combos = Array.isArray(body.combination_ids) ? [...new Set(body.combination_ids.map(v.toInt))] : null;
  if (combos && combos.some((c) => !db.prepare("SELECT 1 FROM subject_combinations WHERE id = ?").get(c))) errors.combination_ids = "Unknown subject combination";
  const docs = Array.isArray(body.document_requirement_ids) ? [...new Set(body.document_requirement_ids.map(v.toInt))] : null;
  if (docs && docs.some((d) => !db.prepare("SELECT 1 FROM document_requirements WHERE id = ?").get(d))) errors.document_requirement_ids = "Unknown document requirement";
  const formats = Array.isArray(body.study_formats) ? body.study_formats.map((x) => v.cleanText(x, 40)).filter(Boolean) : String(body.study_formats || "").split(",").map((x) => x.trim()).filter(Boolean);
  const languages = Array.isArray(body.languages) ? body.languages.map((x) => v.cleanText(x, 40)).filter(Boolean) : String(body.languages || "").split(",").map((x) => x.trim()).filter(Boolean);
  const duration = intField(errors, "duration_years", body.duration_years, { min: 1, max: 8, label: "Duration" });
  if (Object.keys(errors).length) {
    bad(res, errors);
    return null;
  }
  return {
    code,
    name,
    faculty_id: facultyId,
    description: v.cleanText(body.description, 2000) || null,
    study_formats: JSON.stringify(formats),
    languages: JSON.stringify(languages),
    duration_years: duration,
    is_active: body.is_active === undefined ? 1 : bool(body.is_active),
    accepting_applications: body.accepting_applications === undefined ? 1 : bool(body.accepting_applications),
    data_verified: bool(body.data_verified),
    notes: v.cleanText(body.notes, 1000) || null,
    combos,
    docs,
  };
}

function saveLinks(programId, p) {
  if (p.combos) {
    db.prepare("DELETE FROM program_combinations WHERE program_id = ?").run(programId);
    const ins = db.prepare("INSERT INTO program_combinations (program_id, combination_id) VALUES (?, ?)");
    for (const c of p.combos) ins.run(programId, c);
  }
  if (p.docs) {
    db.prepare("DELETE FROM program_document_requirements WHERE program_id = ?").run(programId);
    const ins = db.prepare("INSERT INTO program_document_requirements (program_id, requirement_id, is_required) VALUES (?, ?, 1)");
    for (const d of p.docs) ins.run(programId, d);
  }
}

router.post("/programs", (req, res) => {
  const p = programInput(req.body || {}, res);
  if (!p) return;
  const id = db.transaction(() => {
    const info = db
      .prepare(
        `INSERT INTO programs (university, program_name, required_documents, code, faculty_id, description, study_formats, languages, duration_years,
         is_active, accepting_applications, data_verified, notes, updated_at)
         VALUES ('Suleyman Demirel University', @name, '[]', @code, @faculty_id, @description, @study_formats, @languages, @duration_years,
         @is_active, @accepting_applications, @data_verified, @notes, datetime('now'))`
      )
      .run(p);
    saveLinks(info.lastInsertRowid, p);
    return info.lastInsertRowid;
  })();
  db.audit(req, "program_created", "program", id, { code: p.code, name: p.name });
  res.status(201).json({ id });
});

router.put("/programs/:id", (req, res) => {
  const id = v.toInt(req.params.id);
  if (!db.prepare("SELECT 1 FROM programs WHERE id = ?").get(id)) return res.status(404).json({ error: "Program not found." });
  const p = programInput(req.body || {}, res, id);
  if (!p) return;
  db.transaction(() => {
    db.prepare(
      `UPDATE programs SET program_name = @name, code = @code, faculty_id = @faculty_id, description = @description, study_formats = @study_formats,
       languages = @languages, duration_years = @duration_years, is_active = @is_active, accepting_applications = @accepting_applications,
       data_verified = @data_verified, notes = @notes, university = 'Suleyman Demirel University', updated_at = datetime('now') WHERE id = @id`
    ).run({ ...p, id });
    saveLinks(id, p);
  })();
  db.audit(req, "program_updated", "program", id, { code: p.code, name: p.name, is_active: p.is_active });
  res.json({ ok: true });
});

router.delete("/programs/:id", (req, res) => {
  const id = v.toInt(req.params.id);
  const used = db.prepare("SELECT COUNT(*) c FROM applications WHERE program_id = ? OR legacy_program_id = ?").get(id, id).c;
  if (used) return res.status(409).json({ error: `${used} application(s) reference this program. Deactivate it instead of deleting it.` });
  const r = db.transaction(() => {
    db.prepare("UPDATE deadlines SET program_id = NULL WHERE program_id = ?").run(id);
    return db.prepare("DELETE FROM programs WHERE id = ?").run(id);
  })();
  if (!r.changes) return res.status(404).json({ error: "Program not found." });
  db.audit(req, "program_deleted", "program", id);
  res.json({ ok: true });
});

router.put("/programs/:id/rules/:year", (req, res) => {
  const id = v.toInt(req.params.id);
  const year = v.toInt(req.params.year);
  if (!db.prepare("SELECT 1 FROM programs WHERE id = ?").get(id)) return res.status(404).json({ error: "Program not found." });
  if (!Number.isInteger(year) || year < 2020 || year > 2100) return res.status(400).json({ error: "Invalid admission year." });
  const b = req.body || {};
  const errors = {};
  const max = 140;
  const rule = {
    program_id: id,
    admission_year: year,
    min_total_score: intField(errors, "min_total_score", b.min_total_score, { min: 0, max, label: "Minimum total score" }),
    min_profile_score: intField(errors, "min_profile_score", b.min_profile_score, { min: 0, max: 50, label: "Minimum per profile subject" }),
    extra_requirements: v.cleanText(b.extra_requirements, 1000) || null,
    grant_available: nullableBool(b.grant_available),
    grant_quota: intField(errors, "grant_quota", b.grant_quota, { min: 0, max: 100000, label: "Grant quota" }),
    grant_reference_score: intField(errors, "grant_reference_score", b.grant_reference_score, { min: 0, max, label: "Reference grant score" }),
    paid_available: b.paid_available === undefined ? 1 : bool(b.paid_available),
    paid_min_score: intField(errors, "paid_min_score", b.paid_min_score, { min: 0, max, label: "Paid-study threshold" }),
    grant_min_score: intField(errors, "grant_min_score", b.grant_min_score, { min: 0, max, label: "Grant threshold" }),
    data_status: ["verified", "needs_verification", "missing", "outdated"].includes(b.data_status) ? b.data_status : "needs_verification",
    source_url: v.cleanText(b.source_url, 500) || null,
    entrance_exam: v.cleanText(b.entrance_exam, 1000) || null,
    combination_note: v.cleanText(b.combination_note, 300) || null,
    tuition_amount: intField(errors, "tuition_amount", b.tuition_amount, { min: 0, max: 1_000_000_000, label: "Tuition" }),
    tuition_currency: v.cleanText(b.tuition_currency || "KZT", 5).toUpperCase(),
    tuition_year: intField(errors, "tuition_year", b.tuition_year, { min: 2020, max: 2100, label: "Tuition year" }),
    verified: 0,
    source_note: v.cleanText(b.source_note, 1000) || null,
    updated_by: req.user.id,
  };
  // "verified" is accepted from older clients and means the same as data_status = verified.
  if (b.data_status === undefined && bool(b.verified)) rule.data_status = "verified";
  if (rule.source_url && !/^https?:\/\/\S+$/i.test(rule.source_url)) errors.source_url = "Enter a full link starting with https://";
  if (rule.data_status === "verified") {
    if (!rule.source_url) errors.source_url = "A verified rule needs the official source link";
    if (rule.grant_min_score === null && rule.paid_min_score === null) errors.grant_min_score = "A verified rule needs at least one published threshold";
  }
  if (Number.isInteger(rule.grant_min_score) && Number.isInteger(rule.paid_min_score) && rule.grant_min_score < rule.paid_min_score) {
    errors.grant_min_score = "The grant threshold is normally not lower than the paid-study threshold. Check the values.";
  }
  rule.verified = rule.data_status === "verified" ? 1 : 0;
  const before = db.prepare("SELECT data_status, verified_at FROM program_admission_rules WHERE program_id = ? AND admission_year = ?").get(id, year);
  rule.verified_at = rule.verified ? (before && before.data_status === "verified" && before.verified_at ? before.verified_at : new Date().toISOString().slice(0, 10)) : null;
  if (Object.keys(errors).length) return bad(res, errors);
  db.prepare(
    `INSERT INTO program_admission_rules (program_id, admission_year, min_total_score, min_profile_score, extra_requirements, grant_available, grant_quota,
       grant_reference_score, paid_available, paid_min_score, tuition_amount, tuition_currency, tuition_year, verified, source_note, updated_by, updated_at,
       grant_min_score, data_status, source_url, verified_at, entrance_exam, combination_note)
     VALUES (@program_id, @admission_year, @min_total_score, @min_profile_score, @extra_requirements, @grant_available, @grant_quota, @grant_reference_score,
       @paid_available, @paid_min_score, @tuition_amount, @tuition_currency, @tuition_year, @verified, @source_note, @updated_by, datetime('now'),
       @grant_min_score, @data_status, @source_url, @verified_at, @entrance_exam, @combination_note)
     ON CONFLICT(program_id, admission_year) DO UPDATE SET min_total_score = excluded.min_total_score, min_profile_score = excluded.min_profile_score,
       extra_requirements = excluded.extra_requirements, grant_available = excluded.grant_available, grant_quota = excluded.grant_quota,
       grant_reference_score = excluded.grant_reference_score, paid_available = excluded.paid_available, paid_min_score = excluded.paid_min_score,
       tuition_amount = excluded.tuition_amount, tuition_currency = excluded.tuition_currency, tuition_year = excluded.tuition_year,
       verified = excluded.verified, source_note = excluded.source_note, updated_by = excluded.updated_by, updated_at = datetime('now'),
       grant_min_score = excluded.grant_min_score, data_status = excluded.data_status, source_url = excluded.source_url, verified_at = excluded.verified_at,
       entrance_exam = excluded.entrance_exam, combination_note = excluded.combination_note`
  ).run(rule);
  db.audit(req, "admission_rule_saved", "program", id, rule);
  res.json({ ok: true, rule: db.prepare("SELECT * FROM program_admission_rules WHERE program_id = ? AND admission_year = ?").get(id, year) });
});

router.get("/programs/:id/threshold-history", (req, res) => {
  res.json(db.prepare("SELECT * FROM program_threshold_history WHERE program_id = ? ORDER BY year IS NULL, year DESC, id DESC").all(v.toInt(req.params.id)));
});

router.post("/rules/copy", (req, res) => {
  const from = v.toInt(req.body?.from_year);
  const to = v.toInt(req.body?.to_year);
  if (!Number.isInteger(from) || !Number.isInteger(to) || from === to) return res.status(400).json({ error: "Choose two different admission years." });
  const r = db
    .prepare(
      `INSERT OR IGNORE INTO program_admission_rules (program_id, admission_year, min_total_score, min_profile_score, extra_requirements, grant_available,
         grant_quota, grant_reference_score, paid_available, paid_min_score, tuition_amount, tuition_currency, tuition_year, verified, source_note, updated_by)
       SELECT program_id, ?, min_total_score, min_profile_score, extra_requirements, NULL, NULL, NULL, paid_available, NULL, NULL, tuition_currency, NULL, 0,
         'Copied from ' || ? || '. Thresholds, grant data and tuition were not copied, so earlier values are never treated as confirmed for the new year.', ?
       FROM program_admission_rules WHERE admission_year = ?`
    )
    .run(to, from, req.user.id, from);
  db.audit(req, "admission_rules_copied", "program_admission_rules", null, { from, to, created: r.changes });
  res.json({ ok: true, created: r.changes });
});

// ---------- Document requirements ----------
router.get("/document-requirements", (req, res) => {
  res.json(db.prepare("SELECT r.*, (SELECT COUNT(*) FROM documents d WHERE d.requirement_id = r.id) AS document_count FROM document_requirements r ORDER BY sort_order, id").all());
});

function requirementInput(body, res, id) {
  const errors = {};
  const code = v.cleanText(body.code, 40).toLowerCase();
  const name = v.cleanText(body.name, 150);
  if (!/^[a-z][a-z0-9_]{1,39}$/.test(code)) errors.code = "Code: 2–40 lowercase English letters, digits or '_', starting with a letter";
  else if (db.prepare("SELECT 1 FROM document_requirements WHERE code = ? AND id <> ?").get(code, id || 0)) errors.code = "This code is already used";
  if (!name) errors.name = "Name is required";
  else textField(errors, "name", name, { label: "Name", max: 80, words: true });
  textField(errors, "description", body.description, { label: "Instructions", max: 500 });
  const formats = String(body.accepted_formats || "pdf,jpg,jpeg,png").toLowerCase().split(",").map((x) => x.trim()).filter(Boolean);
  if (!formats.length || formats.some((f) => !["pdf", "jpg", "jpeg", "png"].includes(f))) errors.accepted_formats = "Allowed formats: pdf, jpg, jpeg, png";
  const sort = intField(errors, "sort_order", body.sort_order ?? 0, { min: 0, max: 1000, label: "Order" });
  if (Object.keys(errors).length) {
    bad(res, errors);
    return null;
  }
  return {
    code,
    name,
    description: v.cleanText(body.description, 1000) || null,
    is_required: body.is_required === undefined ? 1 : bool(body.is_required),
    applies_to_all: body.applies_to_all === undefined ? 1 : bool(body.applies_to_all),
    accepted_formats: formats.join(","),
    sort_order: sort ?? 0,
    is_active: body.is_active === undefined ? 1 : bool(body.is_active),
  };
}

router.post("/document-requirements", (req, res) => {
  const r = requirementInput(req.body || {}, res);
  if (!r) return;
  const info = db
    .prepare(
      "INSERT INTO document_requirements (code, name, description, is_required, applies_to_all, accepted_formats, sort_order, is_active) VALUES (@code, @name, @description, @is_required, @applies_to_all, @accepted_formats, @sort_order, @is_active)"
    )
    .run(r);
  db.audit(req, "document_requirement_created", "document_requirement", info.lastInsertRowid, r);
  res.status(201).json({ id: info.lastInsertRowid });
});

router.put("/document-requirements/:id", (req, res) => {
  const id = v.toInt(req.params.id);
  if (!db.prepare("SELECT 1 FROM document_requirements WHERE id = ?").get(id)) return res.status(404).json({ error: "Requirement not found." });
  const r = requirementInput(req.body || {}, res, id);
  if (!r) return;
  db.prepare(
    "UPDATE document_requirements SET code = @code, name = @name, description = @description, is_required = @is_required, applies_to_all = @applies_to_all, accepted_formats = @accepted_formats, sort_order = @sort_order, is_active = @is_active WHERE id = @id"
  ).run({ ...r, id });
  db.audit(req, "document_requirement_updated", "document_requirement", id, r);
  res.json({ ok: true });
});

// Any requirement can be deleted. When applicants already uploaded files for it, the admin must confirm
// (?with_files=1): those files are deleted too and the affected applications are re-checked.
router.delete("/document-requirements/:id", (req, res) => {
  const id = v.toInt(req.params.id);
  if (!db.prepare("SELECT 1 FROM document_requirements WHERE id = ?").get(id)) return res.status(404).json({ error: "Requirement not found." });
  const docs = db.prepare("SELECT id, file_path, application_id FROM documents WHERE requirement_id = ?").all(id);
  if (docs.length && req.query.with_files !== "1") return res.status(409).json({ error: `Applicants have uploaded ${docs.length} file(s) for this requirement. Confirm to delete them too.`, files: docs.length });
  db.transaction(() => {
    db.prepare("DELETE FROM documents WHERE requirement_id = ?").run(id);
    db.prepare("DELETE FROM document_requirements WHERE id = ?").run(id);
  })();
  const { uploadDir } = require("./documents");
  for (const d of docs) if (d.file_path) fs.unlink(path.join(uploadDir, path.basename(String(d.file_path))), () => {});
  for (const appId of new Set(docs.map((d) => d.application_id))) {
    try {
      workflow.sync(appId, req.user);
    } catch {
      /* the application is re-checked on its next change */
    }
  }
  db.audit(req, "document_requirement_deleted", "document_requirement", id, docs.length ? { files_deleted: docs.length } : undefined);
  res.json({ ok: true, files_deleted: docs.length });
});

// ---------- Deadlines ----------
// "unt" is kept only so old rows stay valid; it is no longer offered for new deadlines.
const DEADLINE_KINDS = ["general", "documents", "program", "submission", "exam", "review", "enrollment", "payment", "dormitory", "unt"];
const DEADLINE_STATUSES = ["confirmed", "estimated", "tba", "unverified"];
router.get("/deadlines", (req, res) => {
  const year = v.toInt(req.query.year);
  const where = Number.isInteger(year) ? "WHERE d.admission_year = ? OR d.admission_year IS NULL" : "";
  const sql = `SELECT d.*, p.code AS program_code, p.program_name FROM deadlines d LEFT JOIN programs p ON p.id = d.program_id ${where}
     ORDER BY d.due_date IS NULL, d.due_date, d.start_date IS NULL, d.start_date, d.sort_order, d.id`;
  res.json(Number.isInteger(year) ? db.prepare(sql).all(year) : db.prepare(sql).all());
});

function deadlineInput(body, res) {
  const errors = {};
  const title = v.cleanText(body.title, 200);
  if (!title) errors.title = "Title is required";
  else textField(errors, "title", title, { label: "Title", max: 100, words: true });
  textField(errors, "estimated_period", body.estimated_period, { label: "Estimated period", max: 60 });
  textField(errors, "applicant_group", body.applicant_group, { label: "Applicant group", max: 120 });
  textField(errors, "description", body.description, { label: "Description", max: 500 });
  const due = body.due_date ? String(body.due_date) : null;
  const start = body.start_date ? String(body.start_date) : null;
  // Round 29: the admin no longer picks a status; it follows from what is filled in (a date = confirmed,
  // only a period = estimated, nothing = to be announced). An explicit status from an API client still works.
  const periodIn = v.cleanText(body.estimated_period, 120) || null;
  const status = DEADLINE_STATUSES.includes(body.status) ? body.status : due ? "confirmed" : periodIn ? "estimated" : "tba";
  const explicit = DEADLINE_STATUSES.includes(body.status);
  if (due && !v.isIsoDate(due)) errors.due_date = "Enter a valid date";
  if (start && !v.isIsoDate(start)) errors.start_date = "Enter a valid date";
  if (status === "confirmed" && !due) errors.due_date = "A confirmed deadline needs its official due date";
  if (status === "tba" && due) errors.due_date = "Leave the date empty while the deadline is to be announced";
  const estimatedPeriod = v.cleanText(body.estimated_period, 120) || null;
  if (status === "estimated" && due) errors.due_date = "An estimate has no exact date; leave the date empty and describe the period";
  if (status === "estimated" && !estimatedPeriod) errors.estimated_period = "Enter the estimated period, for example “August 2027”";
  if (start && due && start > due) errors.start_date = "The start date must be before the due date";
  const sourceUrl = v.cleanText(body.source_url, 500) || null;
  if (sourceUrl && !/^https?:\/\/\S+$/i.test(sourceUrl)) errors.source_url = "Enter a full link starting with https://";
  if (explicit && status === "confirmed" && !sourceUrl) errors.source_url = "Add the official source link for a confirmed deadline";
  const kind = DEADLINE_KINDS.includes(body.kind) ? body.kind : "general";
  const programId = v.toInt(body.program_id);
  if (programId !== null && !db.prepare("SELECT 1 FROM programs WHERE id = ?").get(programId)) errors.program_id = "Program not found";
  const year = intField(errors, "admission_year", body.admission_year, { min: 2020, max: 2100, label: "Admission year" });
  if (Object.keys(errors).length) {
    bad(res, errors);
    return null;
  }
  return {
    title,
    due_date: due,
    start_date: start,
    status,
    estimated_period: estimatedPeriod,
    source_url: sourceUrl,
    applicant_group: v.cleanText(body.applicant_group, 200) || null,
    description: v.cleanText(body.description, 1000) || null,
    kind,
    program_id: programId,
    admission_year: year,
    is_active: body.is_active === undefined ? 1 : bool(body.is_active),
    verified: status === "confirmed" ? 1 : 0,
  };
}

router.post("/deadlines", (req, res) => {
  const d = deadlineInput(req.body || {}, res);
  if (!d) return;
  const info = db
    .prepare("INSERT INTO deadlines (title, due_date, start_date, status, estimated_period, source_url, applicant_group, description, kind, program_id, admission_year, is_active, verified) VALUES (@title, @due_date, @start_date, @status, @estimated_period, @source_url, @applicant_group, @description, @kind, @program_id, @admission_year, @is_active, @verified)")
    .run(d);
  db.audit(req, "deadline_created", "deadline", info.lastInsertRowid, d);
  res.status(201).json({ id: info.lastInsertRowid });
});

router.put("/deadlines/:id", (req, res) => {
  const id = v.toInt(req.params.id);
  const before = db.prepare("SELECT * FROM deadlines WHERE id = ?").get(id);
  if (!before) return res.status(404).json({ error: "Deadline not found." });
  const d = deadlineInput(req.body || {}, res);
  if (!d) return;
  db.prepare(
    "UPDATE deadlines SET title = @title, due_date = @due_date, start_date = @start_date, status = @status, estimated_period = @estimated_period, source_url = @source_url, applicant_group = @applicant_group, description = @description, kind = @kind, program_id = @program_id, admission_year = @admission_year, is_active = @is_active, verified = @verified WHERE id = @id"
  ).run({ ...d, id });
  db.audit(req, "deadline_updated", "deadline", id, { before: { title: before.title, due_date: before.due_date }, after: { title: d.title, due_date: d.due_date } });
  res.json({ ok: true });
});

router.delete("/deadlines/:id", (req, res) => {
  const r = db.prepare("DELETE FROM deadlines WHERE id = ?").run(v.toInt(req.params.id));
  if (!r.changes) return res.status(404).json({ error: "Deadline not found." });
  db.audit(req, "deadline_deleted", "deadline", v.toInt(req.params.id));
  res.json({ ok: true });
});

// ---------- FAQ ----------
router.get("/faq", (req, res) => res.json(db.prepare("SELECT * FROM faq ORDER BY sort_order, id").all()));

// Searches that found nothing in the last 30 days, most frequent first: questions the FAQ is missing.
router.get("/faq/missed", (req, res) => {
  res.json(
    db
      .prepare("SELECT query, COUNT(*) AS times, MAX(created_at) AS last_at FROM faq_searches WHERE created_at > datetime('now', '-30 days') GROUP BY query ORDER BY times DESC, last_at DESC LIMIT 20")
      .all()
  );
});

function faqInput(body, res) {
  const question = v.cleanText(body.question, 300);
  const answer = v.cleanText(body.answer, 4000);
  const errors = {};
  if (!question) errors.question = "Question is required";
  else textField(errors, "question", question, { label: "Question", max: 150, words: true });
  if (!answer) errors.answer = "Answer is required";
  else textField(errors, "answer", answer, { label: "Answer", max: 1000, words: true });
  textField(errors, "category", body.category, { label: "Category", max: 40 });
  const sort = intField(errors, "sort_order", body.sort_order ?? 0, { min: 0, max: 1000, label: "Order" });
  if (Object.keys(errors).length) {
    bad(res, errors);
    return null;
  }
  return { question, answer, category: v.cleanText(body.category, 60) || null, sort_order: sort ?? 0, is_published: body.is_published === undefined ? 1 : bool(body.is_published) };
}

router.post("/faq", (req, res) => {
  const f = faqInput(req.body || {}, res);
  if (!f) return;
  const info = db.prepare("INSERT INTO faq (question, answer, category, sort_order, is_published, updated_at) VALUES (@question, @answer, @category, @sort_order, @is_published, datetime('now'))").run(f);
  db.audit(req, "faq_created", "faq", info.lastInsertRowid);
  res.status(201).json({ id: info.lastInsertRowid });
});

router.put("/faq/:id", (req, res) => {
  const id = v.toInt(req.params.id);
  if (!db.prepare("SELECT 1 FROM faq WHERE id = ?").get(id)) return res.status(404).json({ error: "FAQ entry not found." });
  const f = faqInput(req.body || {}, res);
  if (!f) return;
  db.prepare("UPDATE faq SET question = @question, answer = @answer, category = @category, sort_order = @sort_order, is_published = @is_published, updated_at = datetime('now') WHERE id = @id").run({ ...f, id });
  db.audit(req, "faq_updated", "faq", id);
  res.json({ ok: true });
});

router.delete("/faq/:id", (req, res) => {
  const result = db.prepare("DELETE FROM faq WHERE id = ?").run(v.toInt(req.params.id));
  if (!result.changes) return res.status(404).json({ error: "FAQ entry not found." });
  db.audit(req, "faq_deleted", "faq", v.toInt(req.params.id));
  res.json({ ok: true });
});

// ---------- Announcements ----------
router.get("/announcements", (req, res) => res.json(db.prepare("SELECT * FROM announcements ORDER BY id DESC LIMIT 100").all()));

router.post("/announcements", (req, res) => {
  // Limits match the form: title up to 30 characters, message up to 1000. Longer text is refused, not cut.
  const rawTitle = typeof req.body?.title === "string" ? req.body.title.trim() : "";
  const rawBody = typeof req.body?.body === "string" ? req.body.body.trim() : "";
  const title = v.cleanText(req.body?.title, 30);
  const body = v.cleanText(req.body?.body, 1000);
  const errors = {};
  if (!title) errors.title = "Title is required";
  else if (rawTitle.length > 30) errors.title = "Title can be at most 30 characters";
  if (!body) errors.body = "Message is required";
  else if (rawBody.length > 1000) errors.body = "Message can be at most 1000 characters";
  if (Object.keys(errors).length) return bad(res, errors);
  const recipients = db.transaction(() => {
    const info = db.prepare("INSERT INTO announcements (title, body, created_by) VALUES (?, ?, ?)").run(title, body, req.user.id);
    const users = db.prepare("SELECT id FROM users WHERE role = 'applicant' AND is_active = 1").all();
    for (const u of users) db.notify(u.id, body, { type: "info", title: `Announcement: ${title}`, link: "/dashboard.html#/notifications", dedupe_key: `announcement:${info.lastInsertRowid}`, category: "announcements" });
    return users.length;
  })();
  db.audit(req, "announcement_published", "announcement", null, { title, recipients });
  res.status(201).json({ ok: true, recipients });
});

// ---------- Users & staff ----------
// Unlocks an account locked after too many wrong passwords (US2).
router.post("/users/:id/unlock", (req, res) => {
  const info = db.prepare("UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = ?").run(Number(req.params.id));
  if (!info.changes) return res.status(404).json({ error: "User not found" });
  db.audit(req, "account_unlocked", "user", Number(req.params.id));
  res.json({ ok: true });
});

router.get("/users", (req, res) => {
  const page = Math.max(1, v.toInt(req.query.page) || 1);
  // ?size= lets the admin page load one large page and split it to fit the window.
  const size = Math.min(500, Math.max(1, v.toInt(req.query.size) || 25));
  const where = [];
  const params = {};
  if (["applicant", "officer", "admin"].includes(req.query.role)) {
    where.push("role = @role");
    params.role = req.query.role;
  }
  const q = String(req.query.q || "").trim().slice(0, 100);
  if (q) {
    where.push("(iin LIKE @q OR email LIKE @q OR first_name LIKE @q OR last_name LIKE @q OR full_name LIKE @q)");
    params.q = `%${q}%`;
  }
  const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const total = db.prepare(`SELECT COUNT(*) c FROM users ${clause}`).get(params).c;
  const rows = db
    .prepare(`SELECT id, iin, email, phone, first_name, last_name, middle_name, full_name, role, is_active, name_needs_review, created_at, last_login_at, CASE WHEN locked_until > datetime('now') THEN locked_until END AS locked_until FROM users ${clause} ORDER BY id DESC LIMIT ${size} OFFSET ${(page - 1) * size}`)
    .all(params);
  res.json({ page, total, pages: Math.max(1, Math.ceil(total / size)), rows: rows.map((r) => ({ ...r, display_name: v.displayName(r) })) });
});

router.post("/users", (req, res) => {
  const b = req.body || {};
  const errors = {};
  const put = (k, m) => {
    if (m) errors[k] = m;
  };
  put("first_name", v.nameError(b.first_name, "First name"));
  put("last_name", v.nameError(b.last_name, "Last name"));
  put("iin", v.iinError(b.iin));
  put("email", v.emailError(b.email));
  put("phone", v.phoneError(b.phone));
  put("password", v.passwordError(b.password));
  if (!["officer", "admin"].includes(b.role)) errors.role = "Choose officer or admin";
  const iin = v.normalizeIin(b.iin);
  const email = v.normalizeEmail(b.email);
  if (!errors.iin && db.prepare("SELECT 1 FROM users WHERE iin = ?").get(iin)) errors.iin = "This IIN is already registered";
  if (!errors.email && db.prepare("SELECT 1 FROM users WHERE email = ?").get(email)) errors.email = "This email is already registered";
  if (Object.keys(errors).length) return bad(res, errors);
  const first = v.normalizeName(b.first_name);
  const last = v.normalizeName(b.last_name);
  const info = db
    .prepare("INSERT INTO users (iin, phone, email, password_hash, full_name, first_name, last_name, role, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))")
    .run(iin, v.normalizePhone(b.phone), email, bcrypt.hashSync(b.password, 10), `${first} ${last}`, first, last, b.role);
  db.audit(req, "staff_created", "user", info.lastInsertRowid, { role: b.role, email });
  res.status(201).json({ id: info.lastInsertRowid });
});

router.put("/users/:id", (req, res) => {
  const id = v.toInt(req.params.id);
  const user = db.prepare("SELECT * FROM users WHERE id = ?").get(id);
  if (!user) return res.status(404).json({ error: "User not found." });
  const role = req.body?.role ?? user.role;
  const active = req.body?.is_active === undefined ? user.is_active : bool(req.body.is_active);
  if (!["applicant", "officer", "admin"].includes(role)) return bad(res, { role: "Invalid role" });
  if (id === req.user.id && (role !== "admin" || !active)) return res.status(400).json({ error: "You cannot remove your own administrator access." });
  if (user.role === "applicant" && role !== "applicant") return res.status(400).json({ error: "Applicant accounts cannot be turned into staff accounts. Create a separate staff account." });
  if (user.role !== "applicant" && role === "applicant") return res.status(400).json({ error: "Staff accounts cannot be turned into applicant accounts." });
  db.prepare("UPDATE users SET role = ?, is_active = ?, token_version = token_version + CASE WHEN ? <> role OR ? <> is_active THEN 1 ELSE 0 END, updated_at = datetime('now') WHERE id = ?").run(role, active, role, active, id);
  db.audit(req, "user_updated", "user", id, { role, is_active: active });
  res.json({ ok: true });
});

// One-time password reset link, shown once to the administrator (no email is sent).
router.post("/users/:id/reset-link", (req, res) => {
  const id = v.toInt(req.params.id);
  const user = db.prepare("SELECT id, email FROM users WHERE id = ?").get(id);
  if (!user) return res.status(404).json({ error: "User not found." });
  const token = crypto.randomBytes(32).toString("base64url");
  const hash = crypto.createHash("sha256").update(token).digest("hex");
  db.transaction(() => {
    db.prepare("UPDATE password_resets SET status = 'superseded' WHERE user_id = ? AND status IN ('requested','issued','failed','locked')").run(id);
    db.prepare("INSERT INTO password_resets (user_id, token_hash, status, expires_at, created_by) VALUES (?, ?, 'issued', datetime('now', '+60 minutes'), ?)").run(id, hash, req.user.id);
  })();
  db.audit(req, "password_reset_link_issued", "user", id);
  res.json({ ok: true, path: `/forgot-password.html?token=${token}`, expires_in_minutes: 60 });
});

router.get("/password-resets", (req, res) => {
  res.json(
    db
      .prepare(
        `SELECT r.id, r.user_id, r.requested_login, r.status, r.created_by, r.created_at, r.expires_at, u.email, u.first_name, u.last_name, u.full_name, u.role
         FROM password_resets r LEFT JOIN users u ON u.id = r.user_id ORDER BY r.id DESC LIMIT 100`
      )
      .all()
      .map((r) => ({ ...r, display_name: r.user_id ? v.displayName(r) : null }))
  );
});

// Closes an open request without creating a link (e.g. the person was helped in person). For an account,
// every open request of that account is closed, so the badge drops by one.
router.post("/password-resets/:id/dismiss", (req, res) => {
  const row = db.prepare("SELECT id, user_id FROM password_resets WHERE id = ?").get(v.toInt(req.params.id));
  if (!row) return res.status(404).json({ error: "Request not found." });
  if (row.user_id) db.prepare("UPDATE password_resets SET status = 'dismissed' WHERE user_id = ? AND status IN ('requested','failed','locked')").run(row.user_id);
  else db.prepare("UPDATE password_resets SET status = 'dismissed' WHERE id = ? AND status = 'requested'").run(row.id);
  db.audit(req, "password_reset_dismissed", "password_reset", row.id);
  res.json({ ok: true });
});

// ---------- Audit log ----------
router.get("/audit", (req, res) => {
  const page = Math.max(1, v.toInt(req.query.page) || 1);
  const size = Math.min(500, Math.max(1, v.toInt(req.query.size) || 50));
  const total = db.prepare("SELECT COUNT(*) c FROM audit_log").get().c;
  const rows = db
    .prepare(
      `SELECT l.id, l.action, l.entity, l.entity_id, l.details, l.actor_role, l.ip, l.created_at, TRIM(COALESCE(u.first_name,'') || ' ' || COALESCE(u.last_name,'')) AS actor_name
       FROM audit_log l LEFT JOIN users u ON u.id = l.actor_id ORDER BY l.id DESC LIMIT ? OFFSET ?`
    )
    .all(size, (page - 1) * size);
  res.json({ page, total, pages: Math.max(1, Math.ceil(total / size)), rows });
});

module.exports = router;
