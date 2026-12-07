// Admissions officer workspace API (officers and administrators).
const express = require("express");
const db = require("../db");
const workflow = require("../lib/workflow");
const { requireAuth, requireRole } = require("../middleware/auth");
const v = require("../lib/validators");

const router = express.Router();
router.use(requireAuth, requireRole("officer", "admin"));

function paging(req, max = 100) {
  const page = Math.max(1, v.toInt(req.query.page) || 1);
  const size = Math.min(max, Math.max(5, v.toInt(req.query.page_size) || 20));
  return { page, size, offset: (page - 1) * size };
}

router.get("/summary", (req, res) => {
  const byStatus = Object.fromEntries(Object.keys(workflow.STATUS_LABELS).map((s) => [s, 0]));
  for (const row of db.prepare("SELECT a.status, COUNT(*) c FROM applications a JOIN users u ON u.id = a.user_id WHERE u.role = 'applicant' GROUP BY a.status").all()) {
    byStatus[row.status] = row.c;
  }
  const docCount = (status) => db.prepare("SELECT COUNT(*) c FROM documents WHERE is_current = 1 AND status = ?").get(status).c;
  res.json({
    statuses: Object.entries(byStatus).map(([status, count]) => ({ status, label: workflow.STATUS_LABELS[status] || status, count })),
    total: Object.values(byStatus).reduce((a, b) => a + b, 0),
    documents: { under_review: docCount("under_review"), approved: docCount("approved"), correction_required: docCount("correction_required"), rejected: docCount("rejected") },
    unt_pending: db.prepare("SELECT COUNT(*) c FROM unt_results WHERE status = 'submitted'").get().c,
    apps_docs_pending: db.prepare("SELECT COUNT(DISTINCT application_id) c FROM documents WHERE is_current = 1 AND status = 'under_review'").get().c,
    dorm_pending: db.prepare("SELECT COUNT(*) c FROM applications WHERE dorm_status = 'submitted'").get().c,
    reviewed_by_me: db.prepare("SELECT COUNT(*) c FROM document_reviews WHERE actor_id = ? AND action IN ('approve','reject','request_correction')").get(req.user.id).c,
  });
});

router.get("/applications", (req, res) => {
  const { page, size, offset } = paging(req);
  const where = ["u.role = 'applicant'"];
  const params = {};
  const q = String(req.query.q || "").trim().slice(0, 100);
  if (q) {
    where.push("(u.iin LIKE @q OR u.email LIKE @q OR u.first_name LIKE @q OR u.last_name LIKE @q OR (u.first_name || ' ' || u.last_name) LIKE @q OR u.full_name LIKE @q OR p.code LIKE @q OR p.program_name LIKE @q OR CAST(a.id AS TEXT) = @raw)");
    params.q = `%${q}%`;
    params.raw = q.replace(/^SDU-\d*-0*/i, "");
  }
  if (req.query.status && workflow.STATUS_LABELS[req.query.status]) {
    where.push("a.status = @status");
    params.status = req.query.status;
  }
  if (v.toInt(req.query.faculty_id)) {
    where.push("a.faculty_id = @faculty");
    params.faculty = v.toInt(req.query.faculty_id);
  }
  if (v.toInt(req.query.program_id)) {
    where.push("a.program_id = @program");
    params.program = v.toInt(req.query.program_id);
  }
  if (req.query.pending === "documents") where.push("EXISTS (SELECT 1 FROM documents d WHERE d.application_id = a.id AND d.is_current = 1 AND d.status = 'under_review')");
  if (req.query.pending === "unt") where.push("EXISTS (SELECT 1 FROM unt_results x WHERE x.application_id = a.id AND x.status = 'submitted')");
  const sorts = { updated: "COALESCE(a.updated_at, a.created_at) DESC", created: "a.created_at DESC", score: "un.total_score DESC NULLS LAST", name: "u.last_name, u.first_name" };
  const order = sorts[req.query.sort] || sorts.updated;
  const from = `FROM applications a JOIN users u ON u.id = a.user_id LEFT JOIN programs p ON p.id = a.program_id
                LEFT JOIN faculties f ON f.id = a.faculty_id LEFT JOIN unt_results un ON un.application_id = a.id
                WHERE ${where.join(" AND ")}`;
  const total = db.prepare(`SELECT COUNT(*) c ${from}`).get(params).c;
  const rows = db
    .prepare(
      `SELECT a.id, a.status, a.admission_year, a.created_at, a.updated_at, a.submitted_at, a.eligibility_status, a.progress_percent,
              u.first_name, u.last_name, u.middle_name, u.full_name, u.iin, u.email,
              p.code AS program_code, p.program_name, f.name AS faculty_name, un.total_score, un.status AS unt_status,
              (SELECT COUNT(*) FROM documents d WHERE d.application_id = a.id AND d.is_current = 1 AND d.status = 'under_review') AS docs_pending,
              (SELECT COUNT(*) FROM documents d WHERE d.application_id = a.id AND d.is_current = 1 AND d.status IN ('correction_required','rejected')) AS docs_correction,
              (SELECT COUNT(*) FROM documents d JOIN document_requirements r ON r.id = d.requirement_id WHERE d.application_id = a.id AND d.is_current = 1 AND d.status = 'approved' AND r.is_required = 1 AND r.is_active = 1) AS docs_approved,
              (SELECT COUNT(*) FROM document_requirements r WHERE r.is_required = 1 AND r.is_active = 1) AS docs_required
       ${from} ORDER BY ${order} LIMIT @limit OFFSET @offset`
    )
    .all({ ...params, limit: size, offset });
  res.json({
    page,
    page_size: size,
    total,
    pages: Math.max(1, Math.ceil(total / size)),
    rows: rows.map((r) => ({
      ...r,
      display_name: v.displayName(r),
      number: workflow.formatApplicationNumber(r),
      status_label: workflow.STATUS_LABELS[r.status] || r.status,
    })),
  });
});

function applicationDetail(appId, role) {
  const base = workflow.getApplication(appId);
  if (!base) return null;
  const state = workflow.sync(appId, null);
  const { app, checklist, unt } = state;
  const user = db.prepare("SELECT id, iin, email, phone, first_name, last_name, middle_name, full_name, created_at, last_login_at, is_active FROM users WHERE id = ?").get(app.user_id);
  const program = app.program_id ? workflow.programById(app.program_id, { year: app.admission_year }) : null;
  const legacyProgram = app.legacy_program_id ? db.prepare("SELECT program_name, university FROM programs WHERE id = ?").get(app.legacy_program_id) : null;
  const faculty = app.faculty_id ? db.prepare("SELECT id, name FROM faculties WHERE id = ?").get(app.faculty_id) : null;
  const reviews = db
    .prepare(
      `SELECT r.id, r.document_id, d.doc_type, r.action, r.from_status, r.to_status, r.comment, r.actor_role, r.created_at,
              TRIM(COALESCE(u.first_name,'') || ' ' || COALESCE(u.last_name,'')) AS actor_name
       FROM document_reviews r JOIN documents d ON d.id = r.document_id LEFT JOIN users u ON u.id = r.actor_id
       WHERE d.application_id = ? ORDER BY r.id DESC LIMIT 100`
    )
    .all(app.id);
  return {
    applicant: { ...user, display_name: v.displayName(user) },
    application: {
      ...app,
      number: workflow.formatApplicationNumber(app),
      status_label: workflow.STATUS_LABELS[app.status] || app.status,
      locked: workflow.isLocked(app),
      eligibility_details: undefined,
    },
    faculty,
    program: program ? workflow.publicProgram(program) : null,
    legacy_program: legacyProgram,
    unt: unt ? workflow.publicUnt(unt) : null,
    documents: checklist,
    document_summary: workflow.documentSummary(checklist),
    progress: state.progress,
    assessment: state.assessment,
    history: workflow.statusHistory(app.id),
    document_reviews: reviews,
    transitions: workflow.officerTransitions(state, role),
    blockers: workflow.submissionBlockers(state),
    decision_blockers: workflow.decisionBlockers(state),
  };
}

router.get("/applications/:id", (req, res) => {
  const detail = applicationDetail(v.toInt(req.params.id), req.user.role);
  if (!detail) return res.status(404).json({ error: "Application not found." });
  db.audit(req, "application_viewed", "application", detail.application.id);
  res.set("Cache-Control", "no-store");
  res.json(detail);
});

router.post("/applications/:id/transition", (req, res) => {
  const to = String(req.body?.to || "");
  try {
    workflow.transition(v.toInt(req.params.id), to, req.user, { comment: req.body?.comment, final_funding: req.body?.final_funding });
    db.audit(req, "application_status_changed", "application", v.toInt(req.params.id), { to, comment: req.body?.comment || undefined });
    res.json(applicationDetail(v.toInt(req.params.id), req.user.role));
  } catch (error) {
    if (error instanceof workflow.WorkflowError) return res.status(error.status).json({ error: error.message, ...error.extra });
    throw error;
  }
});

router.patch("/applications/:id/unt", (req, res) => {
  const app = workflow.getApplication(v.toInt(req.params.id));
  if (!app) return res.status(404).json({ error: "Application not found." });
  const unt = workflow.untResult(app.id);
  if (!unt) return res.status(400).json({ error: "The applicant has not entered UNT results yet." });
  const action = req.body?.action;
  const comment = v.cleanText(req.body?.comment, 1000);
  if (!["verify", "request_correction"].includes(action)) return res.status(400).json({ error: "Choose verify or request_correction." });
  if (action === "verify" && !unt.complete) return res.status(400).json({ error: "Incomplete UNT results cannot be verified. Request a correction instead." });
  if (action === "request_correction" && !comment) return res.status(400).json({ error: "Please write what the applicant has to correct.", errors: { comment: "A comment is required" } });
  const status = action === "verify" ? "verified" : "needs_review";
  db.prepare("UPDATE unt_results SET status = ?, reviewer_comment = ?, reviewed_by = ?, reviewed_at = datetime('now') WHERE application_id = ?").run(status, comment || null, req.user.id, app.id);
  db.notify(
    app.user_id,
    action === "verify" ? "Your UNT results were verified by the admissions office." : `Your UNT results need additional review: ${comment}`,
    { type: action === "verify" ? "success" : "action", title: action === "verify" ? "UNT results verified" : "UNT results need review", link: "/dashboard.html#/unt", category: "application" }
  );
  db.audit(req, `unt_${action}`, "application", app.id, { comment: comment || undefined });
  if (action === "request_correction") workflow.returnForCorrection(app.id, req.user, `UNT results: ${comment}`);
  else workflow.withdrawCorrectionIfResolved(app.id, req.user);
  workflow.sync(app.id, req.user);
  res.json(applicationDetail(app.id, req.user.role));
});

// Document review queue (current files only), paginated.
router.get("/documents", (req, res) => {
  const { page, size, offset } = paging(req);
  const where = ["d.is_current = 1"];
  const params = {};
  const status = String(req.query.status ?? "under_review");
  if (status && status !== "all") {
    where.push("d.status = @status");
    params.status = status;
  }
  const q = String(req.query.q || "").trim().slice(0, 100);
  if (q) {
    where.push("(u.iin LIKE @q OR u.email LIKE @q OR u.first_name LIKE @q OR u.last_name LIKE @q OR d.doc_type LIKE @q OR d.file_name LIKE @q)");
    params.q = `%${q}%`;
  }
  const from = `FROM documents d JOIN applications a ON a.id = d.application_id JOIN users u ON u.id = a.user_id WHERE ${where.join(" AND ")}`;
  const total = db.prepare(`SELECT COUNT(*) c ${from}`).get(params).c;
  const rows = db
    .prepare(
      `SELECT d.id, d.doc_type, d.file_name, d.status, d.reviewer_comment, d.uploaded_at, d.reviewed_at, d.version, d.size_bytes, d.mime_type, d.ai_status, d.ai_reason, d.ai_detected, d.ai_overridden, d.ai_auto_decided,
              a.id AS application_id, a.admission_year, u.first_name, u.last_name, u.full_name, u.iin, u.email
       ${from} ORDER BY d.uploaded_at ASC, d.id ASC LIMIT @limit OFFSET @offset`
    )
    .all({ ...params, limit: size, offset });
  res.json({
    page,
    page_size: size,
    total,
    pages: Math.max(1, Math.ceil(total / size)),
    rows: rows.map((r) => ({ ...r, display_name: v.displayName(r), number: workflow.formatApplicationNumber({ id: r.application_id, admission_year: r.admission_year }), status_label: workflow.DOC_STATUS_LABELS[r.status] || r.status })),
  });
});

// ---------- Dormitory review ----------
router.get("/dorm", (req, res) => {
  const s = db.getSettings();
  const rows = db
    .prepare(
      `SELECT a.id, a.dorm_status, a.dorm_requested_at, a.dorm_comment, a.status, a.admission_year, u.first_name, u.last_name, u.full_name, u.iin, p.program_name
       FROM applications a JOIN users u ON u.id = a.user_id LEFT JOIN programs p ON p.id = a.program_id
       WHERE a.dorm_status IN ('submitted','approved','rejected','cancelled') ORDER BY (a.dorm_status = 'submitted') DESC, a.dorm_requested_at`
    )
    .all();
  res.json({
    total_spots: s.dorm_total_spots,
    taken_spots: s.dorm_taken_spots,
    free_spots: Math.max(0, s.dorm_total_spots - s.dorm_taken_spots),
    rows: rows.map((r) => ({ ...r, display_name: v.displayName(r), number: workflow.formatApplicationNumber(r) })),
  });
});

router.patch("/dorm/:id", (req, res) => {
  const app = workflow.getApplication(v.toInt(req.params.id));
  if (!app) return res.status(404).json({ error: "Application not found." });
  const action = req.body?.action;
  const comment = v.cleanText(req.body?.comment, 500);
  if (!["approve", "reject", "revoke"].includes(action)) return res.status(400).json({ error: "Choose approve, reject or revoke." });
  if (action !== "approve" && !comment) return res.status(400).json({ error: "A comment is required.", errors: { comment: "A comment is required" } });

  // Capacity is checked and updated in the same transaction, so the dormitory cannot be overbooked.
  const result = db.transaction(() => {
    const current = db.prepare("SELECT dorm_status FROM applications WHERE id = ?").get(app.id).dorm_status;
    if (action === "approve") {
      if (current !== "submitted") return { error: "Only submitted requests can be approved." };
      const booked = db.prepare("UPDATE settings SET dorm_taken_spots = dorm_taken_spots + 1 WHERE id = 1 AND dorm_taken_spots < dorm_total_spots").run();
      if (!booked.changes) return { error: "There are no free dormitory places left.", status: 409 };
      db.prepare("UPDATE applications SET dorm_status = 'approved', dorm_comment = ? WHERE id = ?").run(comment || null, app.id);
      return { status: "approved" };
    }
    if (action === "reject") {
      if (current !== "submitted") return { error: "Only submitted requests can be rejected." };
      db.prepare("UPDATE applications SET dorm_status = 'rejected', dorm_comment = ? WHERE id = ?").run(comment, app.id);
      return { status: "rejected" };
    }
    if (current !== "approved") return { error: "Only approved places can be revoked." };
    db.prepare("UPDATE settings SET dorm_taken_spots = MAX(dorm_taken_spots - 1, 0) WHERE id = 1").run();
    db.prepare("UPDATE applications SET dorm_status = 'rejected', dorm_comment = ? WHERE id = ?").run(comment, app.id);
    return { status: "rejected" };
  })();
  if (result.error) return res.status(result.status || 400).json({ error: result.error });
  db.notify(
    app.user_id,
    result.status === "approved" ? "Your dormitory application was approved. A place is reserved for you." : `Your dormitory application was not approved: ${comment}`,
    { type: result.status === "approved" ? "success" : "action", title: "Dormitory", link: "/dashboard.html#/dorm", category: "application" }
  );
  db.audit(req, `dorm_${action}`, "application", app.id, { comment: comment || undefined });
  res.json({ ok: true, dorm_status: result.status });
});

module.exports = router;
