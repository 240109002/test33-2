// Application state machine, checklist, progress and the applicant dashboard payload.
// All numbers shown to applicants are computed here from database state.

const db = require("../db");
const { assessApplication, evaluateProgram, DATA_STATUS_LABELS } = require("./eligibility");
const { displayName } = require("./validators");

const STATUS_LABELS = {
  draft: "Draft",
  documents_pending: "Documents pending",
  documents_under_review: "Documents under review",
  documents_correction: "Correction required",
  unt_submitted: "UNT results submitted",
  program_selected: "Program selected",
  eligibility_review: "Under review",
  awaiting_final_decision: "Awaiting final decision",
  accepted: "Accepted",
  rejected: "Rejected",
  enrollment_completed: "Enrollment completed",
};
// Statuses the system derives from the applicant's progress while the application is editable.
const AUTO_STATUSES = ["draft", "documents_pending", "documents_under_review", "documents_correction", "unt_submitted", "program_selected"];
const LOCKED_STATUSES = ["eligibility_review", "awaiting_final_decision", "accepted", "rejected", "enrollment_completed"];

const DOC_STATUS_LABELS = {
  missing: "Not uploaded",
  under_review: "Under review",
  approved: "Approved",
  correction_required: "Correction required",
  rejected: "Rejected",
};
const DOC_NEEDS_ACTION = ["rejected", "correction_required"];

// Manual transitions: from -> { to: { roles, comment: required?, check } }
const TRANSITIONS = {
  program_selected: { eligibility_review: { roles: ["applicant"] } },
  // Only reachable when an officer returned the application (correction_requested = 1). The applicant
  // submits again; an officer can also withdraw the request when nothing needs fixing any more (for example
  // the officer rejected a document by mistake and approved it again).
  documents_correction: { eligibility_review: { roles: ["applicant", "officer", "admin"] } },
  // Round 15: one review step. The officer checks documents and UNT results and decides; there is no
  // separate "eligibility review" step any more.
  eligibility_review: {
    accepted: { roles: ["officer", "admin"] },
    rejected: { roles: ["officer", "admin"], comment: true },
    documents_correction: { roles: ["officer", "admin"], comment: true },
  },
  // Older applications that were moved to this step before round 15 can still be decided.
  awaiting_final_decision: {
    accepted: { roles: ["officer", "admin"] },
    rejected: { roles: ["officer", "admin"], comment: true },
    documents_correction: { roles: ["officer", "admin"], comment: true },
  },
  accepted: {
    enrollment_completed: { roles: ["officer", "admin"] },
    eligibility_review: { roles: ["admin"], comment: true },
  },
  rejected: { eligibility_review: { roles: ["admin"], comment: true } },
  enrollment_completed: {},
};

const REVIEW_STATUSES = ["eligibility_review", "awaiting_final_decision"];
const DECIDED_STATUSES = ["accepted", "rejected", "enrollment_completed"];
function isLocked(app) {
  return LOCKED_STATUSES.includes(app.status);
}
// After a decision nothing can change. Before it, a submitted application can still be edited (see reopenForChange).
function isDecided(app) {
  return DECIDED_STATUSES.includes(app.status);
}
function isUnderReview(app) {
  return REVIEW_STATUSES.includes(app.status);
}

function getApplicationForUser(userId) {
  let app = db.prepare("SELECT * FROM applications WHERE user_id = ? ORDER BY id LIMIT 1").get(userId);
  if (!app) {
    const settings = db.getSettings();
    const info = db
      .prepare("INSERT INTO applications (user_id, university, admission_year, status) VALUES (?, 'Suleyman Demirel University', ?, 'draft')")
      .run(userId, settings.current_admission_year);
    db.prepare("INSERT INTO application_status_history (application_id, to_status, changed_by, actor_role, comment) VALUES (?, 'draft', ?, 'system', 'Application created')").run(info.lastInsertRowid, userId);
    app = db.prepare("SELECT * FROM applications WHERE id = ?").get(info.lastInsertRowid);
  }
  return app;
}

function getApplication(id) {
  return db.prepare("SELECT * FROM applications WHERE id = ?").get(id);
}

function parseJson(raw, fallback) {
  try {
    const value = JSON.parse(raw);
    return value ?? fallback;
  } catch {
    return fallback;
  }
}

// ---------- Catalog helpers ----------
function combinationRows({ activeOnly = true } = {}) {
  return db
    .prepare(
      `SELECT c.id, c.subject1_id, c.subject2_id, c.is_active, c.verified, c.notes,
              s1.name AS subject1_name, s2.name AS subject2_name, s1.code AS subject1_code, s2.code AS subject2_code
       FROM subject_combinations c
       JOIN unt_subjects s1 ON s1.id = c.subject1_id
       JOIN unt_subjects s2 ON s2.id = c.subject2_id
       ${activeOnly ? "WHERE c.is_active = 1 AND s1.is_active = 1 AND s2.is_active = 1" : ""}
       ORDER BY s1.name, s2.name`
    )
    .all()
    .map((c) => ({ ...c, name: `${c.subject1_name} + ${c.subject2_name}` }));
}

function programRows({ includeInactive = false, year } = {}) {
  const admissionYear = year || db.getSettings().current_admission_year;
  const programs = db
    .prepare(
      `SELECT p.*, f.name AS faculty_name, f.code AS faculty_code
       FROM programs p LEFT JOIN faculties f ON f.id = p.faculty_id
       WHERE p.university = 'Suleyman Demirel University' ${includeInactive ? "" : "AND p.is_active = 1 AND (f.id IS NULL OR f.is_active = 1)"}
       ORDER BY f.sort_order, p.code`
    )
    .all();
  const combos = combinationRows({ activeOnly: true });
  const comboById = new Map(combos.map((c) => [c.id, c]));
  const links = db.prepare("SELECT program_id, combination_id FROM program_combinations").all();
  const rules = db.prepare("SELECT * FROM program_admission_rules WHERE admission_year = ?").all(admissionYear);
  const ruleBy = new Map(rules.map((r) => [r.program_id, r]));
  // Latest published value per program (year not confirmed for this admission year). Context only.
  const historyBy = new Map();
  for (const h of db.prepare("SELECT * FROM program_threshold_history WHERE kind = 'published_minimum' ORDER BY year IS NULL, year DESC, id DESC").all()) {
    if (!historyBy.has(h.program_id)) historyBy.set(h.program_id, { year: h.year, grant_min_score: h.grant_min_score, paid_min_score: h.paid_min_score, source_url: h.source_url, retrieved_at: h.retrieved_at, note: h.note });
  }
  return programs.map((p) => {
    const ids = links.filter((l) => l.program_id === p.id && comboById.has(l.combination_id)).map((l) => l.combination_id);
    return {
      ...p,
      study_formats: parseJson(p.study_formats, []),
      languages: parseJson(p.languages, []),
      required_documents: undefined,
      combination_ids: ids,
      combinations: ids.map((id) => comboById.get(id).name),
      rule: ruleBy.get(p.id) || null,
      history: historyBy.get(p.id) || null,
    };
  });
}

function programById(id, opts = {}) {
  return programRows({ includeInactive: true, ...opts }).find((p) => p.id === Number(id)) || null;
}

// ---------- Documents ----------
function requirementsFor(app) {
  const global = db.prepare("SELECT * FROM document_requirements WHERE is_active = 1 AND applies_to_all = 1").all();
  const specific = app.program_id
    ? db
        .prepare(
          `SELECT r.*, pr.is_required AS program_required FROM program_document_requirements pr
           JOIN document_requirements r ON r.id = pr.requirement_id WHERE pr.program_id = ? AND r.is_active = 1`
        )
        .all(app.program_id)
    : [];
  const map = new Map(global.map((r) => [r.id, { ...r, source: "general" }]));
  for (const r of specific) {
    map.set(r.id, { ...r, is_required: r.program_required, source: "program" });
  }
  return [...map.values()].sort((a, b) => a.sort_order - b.sort_order || a.id - b.id);
}

function currentDocuments(appId) {
  return db.prepare("SELECT * FROM documents WHERE application_id = ? AND is_current = 1 ORDER BY id").all(appId);
}

function documentChecklist(app) {
  const reqs = requirementsFor(app);
  const docs = currentDocuments(app.id);
  const settings = db.getSettings();
  // Documents can be replaced while the application is under review; only a decision closes them.
  const locked = isDecided(app) || !settings.applications_open;
  const items = reqs.map((r) => {
    const docsForReq = docs.filter((d) => d.requirement_id === r.id);
    const doc = docsForReq[docsForReq.length - 1] || null;
    const status = doc ? doc.status : "missing";
    const historyCount = db.prepare("SELECT COUNT(*) c FROM documents WHERE application_id = ? AND requirement_id = ?").get(app.id, r.id).c;
    const canUpload =
      !locked && (!doc || DOC_NEEDS_ACTION.includes(doc.status) || doc.status === "under_review" || (doc.status === "approved" && settings.allow_reupload_approved));
    return {
      requirement_id: r.id,
      code: r.code,
      name: r.name,
      description: r.description,
      accepted_formats: r.accepted_formats || "pdf,jpg,jpeg,png",
      is_required: Boolean(r.is_required),
      source: r.source,
      status,
      status_label: DOC_STATUS_LABELS[status] || status,
      document: doc ? publicDocument(doc) : null,
      versions: historyCount,
      can_upload: canUpload,
      can_delete: Boolean(doc && !locked && !isLocked(app) && doc.status === "under_review" && !doc.reviewed_by),
      action_needed: DOC_NEEDS_ACTION.includes(status),
    };
  });
  // Documents attached to requirements that are no longer on the checklist remain visible.
  const known = new Set(reqs.map((r) => r.id));
  const extra = docs.filter((d) => !known.has(d.requirement_id)).map((d) => ({
    requirement_id: d.requirement_id,
    code: "legacy",
    name: d.doc_type,
    description: "Uploaded earlier; no longer part of the current checklist.",
    is_required: false,
    source: "legacy",
    status: d.status,
    status_label: DOC_STATUS_LABELS[d.status] || d.status,
    document: publicDocument(d),
    versions: 1,
    can_upload: false,
    can_delete: false,
    action_needed: false,
  }));
  return [...items, ...extra];
}

function publicDocument(d) {
  return {
    id: d.id,
    requirement_id: d.requirement_id,
    doc_type: d.doc_type,
    file_name: d.file_name,
    mime_type: d.mime_type,
    size_bytes: d.size_bytes,
    status: d.status,
    status_label: DOC_STATUS_LABELS[d.status] || d.status,
    reviewer_comment: d.reviewer_comment,
    uploaded_at: d.uploaded_at,
    reviewed_at: d.reviewed_at,
    version: d.version,
    ai_check: d.ai_status
      ? { status: d.ai_status, label: AI_STATUS_LABELS[d.ai_status] || d.ai_status, reason: d.ai_reason, detected: d.ai_detected, overridden: Boolean(d.ai_overridden), auto_approved: Boolean(d.ai_auto_decided), checked_at: d.ai_checked_at }
      : null,
  };
}

const AI_STATUS_LABELS = {
  passed: "AI check: looks right",
  mismatch: "AI check: may be the wrong document",
  unsure: "AI check: not sure",
  wrong_person: "AI check: name does not match the profile",
  unreadable: "AI check: hard to read",
  off: "AI check off",
  skipped: "AI check skipped",
  error: "AI check did not run",
};

function documentSummary(checklist) {
  const required = checklist.filter((i) => i.is_required);
  return {
    requiredCount: required.length,
    uploadedCount: required.filter((i) => i.status !== "missing" && !DOC_NEEDS_ACTION.includes(i.status)).length,
    approvedCount: required.filter((i) => i.status === "approved").length,
    missing: required.filter((i) => i.status === "missing").length,
    needsCorrection: required.filter((i) => DOC_NEEDS_ACTION.includes(i.status)).length,
  };
}

// ---------- UNT ----------
function untResult(appId) {
  const row = db
    .prepare(
      `SELECT u.*, s1.name AS subject1_name, s2.name AS subject2_name FROM unt_results u
       LEFT JOIN unt_subjects s1 ON s1.id = u.subject1_id LEFT JOIN unt_subjects s2 ON s2.id = u.subject2_id
       WHERE u.application_id = ?`
    )
    .get(appId);
  if (!row) return null;
  const complete = Number.isInteger(row.total_score) && row.combination_id && row.status !== "incomplete";
  return { ...row, complete: Boolean(complete) };
}

function untComplete(unt) {
  return Boolean(unt && unt.complete);
}

function assessment(app, checklist, unt) {
  const program = app.program_id ? programById(app.program_id, { year: app.admission_year }) : null;
  const rule = program ? program.rule : null;
  return assessApplication({ program, rule, unt: untComplete(unt) ? unt : unt && { ...unt, combination_id: null }, docs: documentSummary(checklist), history: program ? program.history : null });
}

// ---------- Status ----------
function deriveAutoStatus(app, checklist, unt) {
  const docs = documentSummary(checklist);
  if (app.correction_requested || docs.needsCorrection > 0 || (unt && unt.status === "needs_review")) return "documents_correction";
  const anyDoc = checklist.some((i) => i.status !== "missing");
  if (!anyDoc && !untComplete(unt)) return "draft";
  if (docs.missing > 0) return "documents_pending";
  if (!untComplete(unt)) return "documents_under_review";
  if (!app.program_id) return "unt_submitted";
  return "program_selected";
}

function recordStatus(appId, from, to, actor, comment) {
  db.prepare("UPDATE applications SET status = ?, updated_at = datetime('now') WHERE id = ?").run(to, appId);
  db.prepare("INSERT INTO application_status_history (application_id, from_status, to_status, changed_by, actor_role, comment) VALUES (?, ?, ?, ?, ?, ?)").run(
    appId,
    from,
    to,
    actor?.id ?? null,
    actor?.role ?? "system",
    comment ?? null
  );
}

// The applicant changed their UNT results, faculty or program after submitting. The office must not review
// data that is still moving, so the application leaves the review queue and has to be submitted again.
// Call it after the change is saved. Returns true when the application was taken back from review.
function reopenForChange(appId, actor, what) {
  const app = getApplication(appId);
  if (!app || !isUnderReview(app)) return false;
  const next = deriveAutoStatus({ ...app, correction_requested: 0 }, documentChecklist(app), untResult(app.id));
  recordStatus(app.id, app.status, next, actor, `Taken back from review by the applicant to change the ${what}`);
  db.notify(app.user_id, `You changed your ${what}, so your application was taken back from review. Submit it again on the Faculty & program page when you are ready.`, {
    type: "action",
    title: "Submit your application again",
    link: "/dashboard.html#/faculty",
    category: "application",
  });
  return true;
}

// Recomputes the derived status and progress. Locked statuses are never changed here.
function sync(appId, actor) {
  const app = getApplication(appId);
  if (!app) return null;
  const checklist = documentChecklist(app);
  const unt = untResult(app.id);
  if (!isLocked(app)) {
    const next = deriveAutoStatus(app, checklist, unt);
    if (next !== app.status) recordStatus(app.id, app.status, next, actor, null);
  }
  const fresh = getApplication(appId);
  const progressInfo = progress(fresh, checklist, unt);
  const result = assessment(fresh, checklist, unt);
  db.prepare("UPDATE applications SET progress_percent = ?, eligibility_status = ?, eligibility_details = ?, eligibility_checked_at = datetime('now'), ent_score = ? WHERE id = ?").run(
    progressInfo.percent,
    result.status,
    JSON.stringify({ label: result.label, projected: result.projected }),
    unt && Number.isInteger(unt.total_score) ? unt.total_score : fresh.ent_score,
    fresh.id
  );
  return { app: getApplication(appId), checklist, unt, progress: progressInfo, assessment: result };
}

function allowedTransitions(app, role) {
  const options = TRANSITIONS[app.status] || {};
  return Object.entries(options)
    .filter(([, rule]) => rule.roles.includes(role))
    .map(([to, rule]) => ({ to, label: STATUS_LABELS[to], comment_required: Boolean(rule.comment) }));
}

class WorkflowError extends Error {
  constructor(message, status = 400, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

function submissionBlockers(state) {
  const blockers = [];
  const docs = documentSummary(state.checklist);
  if (docs.missing) blockers.push(`Upload all required documents (${docs.missing} missing).`);
  if (docs.needsCorrection) blockers.push(`Fix ${docs.needsCorrection} document(s) that need correction.`);
  if (!untComplete(state.unt)) blockers.push("Enter your UNT results and profile subjects.");
  else if (state.unt.status === "needs_review") blockers.push("Correct your UNT results as requested by the officer.");
  if (!state.app.program_id) blockers.push("Choose a bachelor's program.");
  if (state.assessment.status === "ineligible") blockers.push("Your selected program is not available under the configured rules. Choose another program.");
  if (!db.getSettings().applications_open) blockers.push("Applications are currently closed.");
  return blockers;
}

function canSubmit(state) {
  const { app } = state;
  const submittable = app.status === "program_selected" || (app.status === "documents_correction" && app.correction_requested);
  return Boolean(submittable && submissionBlockers(state).length === 0);
}

/**
 * Validated, role-restricted status change.
 * actor = { id, role }. Throws WorkflowError on invalid transitions.
 */
// What still has to be done before an application can be accepted or enrolled.
function decisionBlockers(state) {
  const blockers = [];
  const docs = documentSummary(state.checklist);
  if (docs.approvedCount < docs.requiredCount) blockers.push(`Approve all required documents (${docs.approvedCount} of ${docs.requiredCount} approved).`);
  if (!state.unt || state.unt.status !== "verified") blockers.push("Verify the UNT results.");
  return blockers;
}

// What still needs fixing before an officer can take back a correction request.
function withdrawBlockers(state) {
  const blockers = [];
  const docs = documentSummary(state.checklist);
  if (docs.needsCorrection) blockers.push(`${docs.needsCorrection} document(s) still marked for correction or rejected.`);
  if (docs.missing) blockers.push(`${docs.missing} required document(s) missing.`);
  if (!untComplete(state.unt)) blockers.push("The UNT results are incomplete.");
  else if (state.unt.status === "needs_review") blockers.push("The UNT results are still marked for correction.");
  if (!state.app.program_id) blockers.push("No program is chosen.");
  return blockers;
}

// Officer actions for the application, each with the reason it is not possible yet (if any).
function officerTransitions(state, role) {
  const blockers = decisionBlockers(state);
  const fromCorrection = state.app.status === "documents_correction";
  return allowedTransitions(state.app, role)
    .filter((t) => !(fromCorrection && t.to === "eligibility_review" && !state.app.correction_requested))
    .map((t) => {
      if (["accepted", "enrollment_completed"].includes(t.to) && blockers.length) return { ...t, blocked: blockers };
      if (fromCorrection && t.to === "eligibility_review") {
        const w = withdrawBlockers(state);
        return w.length ? { ...t, blocked: w } : t;
      }
      return t;
    });
}

// The officer approved the document (or verified the UNT results) that the application was returned for,
// and nothing else needs fixing: the correction request is withdrawn and the application is back under review.
function withdrawCorrectionIfResolved(appId, actor) {
  const app = getApplication(appId);
  if (!app || app.status !== "documents_correction" || !app.correction_requested) return false;
  const state = sync(appId, actor);
  if (withdrawBlockers(state).length) return false;
  transition(appId, "eligibility_review", actor, { comment: "Correction request withdrawn: nothing needs fixing any more." });
  return true;
}

// Sends a submitted application back to the applicant when an officer asks to correct one of its parts
// (a document or the UNT results), so it cannot be decided before the applicant fixes it.
function returnForCorrection(appId, actor, comment) {
  const app = getApplication(appId);
  if (!app || !isUnderReview(app)) return false;
  transition(appId, "documents_correction", actor, { comment, quiet: true });
  return true;
}

function transition(appId, to, actor, { comment, final_funding, quiet = false } = {}) {
  const app = getApplication(appId);
  if (!app) throw new WorkflowError("Application not found.", 404);
  const rule = (TRANSITIONS[app.status] || {})[to];
  if (!rule || !rule.roles.includes(actor.role)) {
    throw new WorkflowError(`The status cannot be changed from "${STATUS_LABELS[app.status] || app.status}" to "${STATUS_LABELS[to] || to}" by your role.`, 403);
  }
  const text = String(comment ?? "").trim().slice(0, 2000);
  if (rule.comment && !text) throw new WorkflowError("A comment explaining the reason is required for this change.");

  const state = sync(appId, actor);
  const withdrawing = to === "eligibility_review" && app.status === "documents_correction" && actor.role !== "applicant";
  if (withdrawing) {
    if (!app.correction_requested) throw new WorkflowError("The applicant has not submitted this application yet.", 400);
    const blockers = withdrawBlockers(state);
    if (blockers.length) throw new WorkflowError("Something still needs to be fixed by the applicant.", 400, { blockers });
  }
  if (to === "eligibility_review" && actor.role === "applicant") {
    if (app.status === "documents_correction" && !app.correction_requested) {
      throw new WorkflowError("Fix the documents or UNT results that need correction first.", 400, { blockers: submissionBlockers(state) });
    }
    const blockers = submissionBlockers(state);
    if (blockers.length) throw new WorkflowError("Your application cannot be submitted yet.", 400, { blockers });
  }
  if (to === "accepted" || to === "enrollment_completed") {
    const blockers = decisionBlockers(state);
    if (blockers.length) {
      throw new WorkflowError(to === "accepted" ? "The application cannot be accepted yet." : "Enrollment cannot be completed yet.", 400, { blockers });
    }
  }
  if (to === "accepted" && final_funding && !["grant", "paid"].includes(final_funding)) throw new WorkflowError("Invalid funding type.");

  db.transaction(() => {
    recordStatus(app.id, app.status, to, actor, text || null);
    if (to === "eligibility_review" && actor.role === "applicant") {
      db.prepare("UPDATE applications SET submitted_at = datetime('now'), correction_requested = 0, correction_comment = NULL WHERE id = ?").run(app.id);
    }
    if (withdrawing) db.prepare("UPDATE applications SET correction_requested = 0, correction_comment = NULL WHERE id = ?").run(app.id);
    if (to === "documents_correction") {
      db.prepare("UPDATE applications SET correction_requested = 1, correction_comment = ? WHERE id = ?").run(text, app.id);
    }
    if (["accepted", "rejected"].includes(to)) {
      db.prepare("UPDATE applications SET decision_comment = ?, decided_by = ?, decided_at = datetime('now'), final_funding = ? WHERE id = ?").run(
        text || null,
        actor.id,
        to === "accepted" ? final_funding || null : null,
        app.id
      );
    }
    if (to === "eligibility_review" && ["accepted", "rejected"].includes(app.status)) {
      db.prepare("UPDATE applications SET decided_by = NULL, decided_at = NULL, final_funding = NULL WHERE id = ?").run(app.id);
    }
  })();

  const messages = {
    eligibility_review:
      actor.role === "applicant"
        ? "Your application was submitted and is now under review by the admissions office. If you change your UNT results, faculty or program, it is taken back from review and you submit it again."
        : withdrawing
          ? "The admissions office withdrew its correction request. Your application is back under review, you do not need to do anything."
          : `The admissions office reopened the review of your application.${text ? " " + text : ""}`,
    documents_correction: `The admissions office returned your application for correction: ${text}`,
    accepted: `Congratulations! Your application was accepted${final_funding === "grant" ? " (state grant)" : final_funding === "paid" ? " (paid study)" : ""}.${text ? " " + text : ""}`,
    rejected: `Your application was not accepted. Reason: ${text}`,
    enrollment_completed: "All documents approved. Enrollment completed.",
  };
  if (quiet) {
    // The caller sends its own notification (for example "Document needs correction").
  } else if (messages[to] && actor.role !== "applicant") {
    db.notify(app.user_id, messages[to], { type: to === "rejected" || to === "documents_correction" ? "action" : "success", title: `Application status: ${STATUS_LABELS[to]}`, link: "/dashboard.html#/faculty", category: "application" });
  } else if (messages[to]) {
    db.notify(app.user_id, messages[to], { type: "info", title: "Application submitted", link: "/dashboard.html#/faculty", category: "application" });
  }
  return sync(app.id, actor);
}

// ---------- Progress ----------
function progress(app, checklist, unt) {
  const docs = documentSummary(checklist);
  const ratio = (a, b) => (b ? a / b : 1);
  const submitted = LOCKED_STATUSES.includes(app.status);
  const decided = ["accepted", "rejected", "enrollment_completed"].includes(app.status);
  const items = [
    { key: "account", label: "Create your applicant account", weight: 5, done: 1, link: "#/overview" },
    {
      key: "documents_uploaded",
      label: `Upload required documents (${docs.uploadedCount} of ${docs.requiredCount})`,
      weight: 25,
      done: ratio(docs.uploadedCount, docs.requiredCount),
      link: "#/documents",
    },
    {
      key: "documents_approved",
      label: `Documents approved by the admissions office (${docs.approvedCount} of ${docs.requiredCount})`,
      weight: 15,
      done: ratio(docs.approvedCount, docs.requiredCount),
      link: "#/documents",
      by_office: true,
    },
    { key: "unt", label: "Enter UNT results and profile subjects", weight: 15, done: untComplete(unt) ? 1 : 0, link: "#/unt" },
    { key: "unt_verified", label: "UNT results verified by the admissions office", weight: 5, done: unt && unt.status === "verified" ? 1 : 0, link: "#/unt", by_office: true },
    { key: "faculty", label: "Choose a faculty", weight: 5, done: app.faculty_id ? 1 : 0, link: "#/faculty" },
    { key: "program", label: "Choose a compatible bachelor's program", weight: 10, done: app.program_id ? 1 : 0, link: "#/faculty" },
    { key: "submitted", label: "Submit your application for review", weight: 10, done: submitted ? 1 : 0, link: "#/faculty" },
    { key: "decision", label: "Final decision by the admissions committee", weight: 10, done: decided ? 1 : 0, link: "#/faculty", by_office: true },
  ];
  const total = items.reduce((s, i) => s + i.weight, 0);
  let percent = Math.round((items.reduce((s, i) => s + i.weight * i.done, 0) / total) * 100);
  if (app.status === "enrollment_completed") percent = 100;
  if (percent === 100 && app.status !== "enrollment_completed") percent = 99; // never show "complete" before enrollment is completed
  return { percent, items: items.map((i) => ({ ...i, done: i.done >= 1, partial: i.done > 0 && i.done < 1 })) };
}

// ---------- Deadlines & reminders ----------
function daysUntil(iso) {
  const [y, m, d] = String(iso).split("-").map(Number);
  const target = Date.UTC(y, m - 1, d);
  const now = new Date();
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((target - today) / 86400000);
}

const DEADLINE_STATUS_LABELS = { confirmed: "Confirmed", estimated: "Estimated", tba: "Awaiting confirmation", unverified: "Unverified" };

function deadlinesFor(app, state) {
  const rows = db
    .prepare(
      `SELECT * FROM deadlines WHERE is_active = 1 AND kind <> 'unt' AND (program_id IS NULL OR program_id = ?)
       AND (admission_year IS NULL OR admission_year = ?)
       ORDER BY due_date IS NULL, due_date, start_date IS NULL, start_date, sort_order, id`
    )
    .all(app.program_id || -1, app.admission_year);
  const docs = state ? documentSummary(state.checklist) : null;
  const taskDone = (kind) => {
    if (!state) return false;
    if (kind === "documents") return docs.missing === 0 && docs.needsCorrection === 0;
    if (kind === "program") return Boolean(app.program_id);
    if (kind === "submission") return LOCKED_STATUSES.includes(app.status);
    return false;
  };
  // The applicant's own "done" marks (personal checklist on the Deadlines page).
  const marks = new Set(db.prepare("SELECT deadline_id FROM deadline_marks WHERE user_id = ?").all(app.user_id).map((r) => r.deadline_id));
  return rows.map((d) => {
    const status = d.status || (d.verified && d.due_date ? "confirmed" : "unverified");
    const hasDate = Boolean(d.due_date) && status !== "tba";
    const days = hasDate ? daysUntil(d.due_date) : null;
    const autoDone = taskDone(d.kind);
    const done = autoDone || marks.has(d.id);
    const state_ = done ? "completed" : !hasDate ? "pending" : days < 0 ? "overdue" : "upcoming";
    return {
      ...d,
      due_date: hasDate ? d.due_date : null,
      status,
      status_label: DEADLINE_STATUS_LABELS[status] || status,
      official: status === "confirmed",
      days_left: days,
      overdue: hasDate && days < 0 && !done,
      task_done: done,
      auto_done: autoDone,
      marked_done: marks.has(d.id),
      timeline: state_,
      urgent: hasDate && days >= 0 && days <= 5 && !done,
    };
  });
}

function sendDeadlineReminders(app, state) {
  const settings = db.getSettings();
  const window = settings.deadline_reminder_days ?? 3;
  for (const d of deadlinesFor(app, state)) {
    if (d.task_done || d.days_left === null || d.days_left < 0 || d.days_left > window) continue;
    const when = d.days_left === 0 ? "today" : d.days_left === 1 ? "1 day left" : `${d.days_left} days left`;
    // Up to three reminders per deadline: when it comes into the window, one day before and on the day.
    const stage = d.days_left === 0 ? "today" : d.days_left === 1 ? "1d" : "window";
    db.notify(app.user_id, `${when === "today" ? "Due today" : when + " until"}: ${d.title} (${d.due_date}).`, {
      type: "warning",
      title: when === "today" ? `Due today: ${d.title}` : "Deadline approaching",
      link: "/dashboard.html#/deadlines",
      dedupe_key: stage === "window" ? `deadline:${d.id}:${d.due_date}` : `deadline:${d.id}:${d.due_date}:${stage}`,
      category: "deadlines",
    });
  }
}

function runAllReminders() {
  const apps = db.prepare("SELECT a.id FROM applications a JOIN users u ON u.id = a.user_id WHERE u.role = 'applicant' AND u.is_active = 1").all();
  for (const { id } of apps) {
    const state = sync(id, null);
    if (state) sendDeadlineReminders(state.app, state);
  }
  return apps.length;
}

// ---------- Dashboard payload ----------
function tasksFor(state) {
  const tasks = [];
  const { app, checklist, unt } = state;
  if (isLocked(app)) {
    if (app.status === "accepted") tasks.push({ text: "Bring your original documents to the admissions office.", link: "#/documents" });
    return tasks;
  }
  if (app.correction_requested) tasks.push({ text: `Correction requested: ${app.correction_comment}`, link: "#/faculty", urgent: true });
  for (const i of checklist.filter((c) => c.action_needed)) tasks.push({ text: `Replace "${i.name}": ${i.document?.reviewer_comment || "correction required"}`, link: "#/documents", urgent: true });
  for (const i of checklist.filter((c) => c.is_required && c.status === "missing")) tasks.push({ text: `Upload "${i.name}"`, link: "#/documents" });
  if (unt && unt.status === "needs_review") tasks.push({ text: `Correct your UNT results: ${unt.reviewer_comment || ""}`, link: "#/unt", urgent: true });
  else if (!untComplete(unt)) tasks.push({ text: unt && unt.legacy_import ? "Add your UNT profile subjects to complete your UNT results" : "Enter your UNT results", link: "#/unt" });
  if (!app.faculty_id) tasks.push({ text: "Choose a faculty", link: "#/faculty" });
  if (!app.program_id) tasks.push({ text: "Choose a bachelor's program", link: "#/faculty" });
  if (canSubmit(state)) tasks.push({ text: "Submit your application for review", link: "#/faculty" });
  return tasks;
}

function statusHistory(appId) {
  return db
    .prepare(
      `SELECT h.id, h.from_status, h.to_status, h.actor_role, h.comment, h.created_at,
              CASE WHEN h.actor_role IN ('officer','admin') THEN TRIM(COALESCE(u.first_name,'') || ' ' || COALESCE(u.last_name,'')) END AS actor_name
       FROM application_status_history h LEFT JOIN users u ON u.id = h.changed_by
       WHERE h.application_id = ? ORDER BY h.id DESC`
    )
    .all(appId)
    .map((h) => ({ ...h, to_label: STATUS_LABELS[h.to_status] || h.to_status, from_label: STATUS_LABELS[h.from_status] || h.from_status }));
}

function applicantView(userId) {
  const base = getApplicationForUser(userId);
  const state = sync(base.id, null);
  sendDeadlineReminders(state.app, state);
  const { app, checklist, unt } = state;
  const user = db.prepare("SELECT id, iin, email, phone, first_name, last_name, middle_name, full_name, name_needs_review, created_at FROM users WHERE id = ?").get(userId);
  const faculty = app.faculty_id ? db.prepare("SELECT id, code, name, description FROM faculties WHERE id = ?").get(app.faculty_id) : null;
  const program = app.program_id ? programById(app.program_id, { year: app.admission_year }) : null;
  const legacyProgram = app.legacy_program_id ? db.prepare("SELECT program_name, university FROM programs WHERE id = ?").get(app.legacy_program_id) : null;
  const unread = db.prepare("SELECT COUNT(*) c FROM notifications WHERE user_id = ? AND is_read = 0").get(userId).c;
  const settings = db.getSettings();
  return {
    applicant: { ...user, display_name: displayName(user), application_number: formatApplicationNumber(app) },
    application: {
      id: app.id,
      number: formatApplicationNumber(app),
      status: app.status,
      status_label: STATUS_LABELS[app.status] || app.status,
      locked: isLocked(app),
      // Submitted but not decided yet: changes are allowed and take the application back from review.
      under_review: isUnderReview(app),
      editable: !isDecided(app) && Boolean(db.getSettings().applications_open),
      admission_year: app.admission_year,
      correction_requested: Boolean(app.correction_requested),
      correction_comment: app.correction_comment,
      submitted_at: app.submitted_at,
      decided_at: app.decided_at,
      decision_comment: app.decision_comment,
      final_funding: app.final_funding,
      dorm_status: app.dorm_status,
      created_at: app.created_at,
      updated_at: app.updated_at,
    },
    faculty,
    program: program ? publicProgram(program) : null,
    legacy_program: legacyProgram,
    unt: unt ? publicUnt(unt) : null,
    documents: checklist,
    document_summary: documentSummary(checklist),
    progress: state.progress,
    assessment: state.assessment,
    tasks: tasksFor(state),
    submission_blockers: isLocked(app) ? [] : submissionBlockers(state),
    can_submit: canSubmit(state),
    deadlines: deadlinesFor(app, state),
    history: statusHistory(app.id).slice(0, 30),
    unread_notifications: unread,
    settings: {
      applications_open: Boolean(settings.applications_open),
      require_documents_before_unt: Boolean(settings.require_documents_before_unt),
      max_upload_mb: settings.max_upload_mb,
      ai_check: require("./doc-ai").ready(),
      unt_max_score: settings.unt_max_score,
      submission_address: settings.submission_address,
      submission_hours: settings.submission_hours,
      dorm_enabled: Boolean(settings.dorm_enabled),
      dorm_total_spots: settings.dorm_total_spots,
      dorm_free_spots: Math.max(0, settings.dorm_total_spots - settings.dorm_taken_spots),
      contact_email: settings.contact_email,
      contact_phone: settings.contact_phone,
      eligibility_note: settings.eligibility_note,
    },
  };
}

function formatApplicationNumber(app) {
  return `SDU-${app.admission_year || ""}-${String(app.id).padStart(5, "0")}`;
}

function publicProgram(p) {
  return {
    id: p.id,
    code: p.code,
    name: p.program_name,
    faculty_id: p.faculty_id,
    faculty_name: p.faculty_name,
    description: p.description,
    study_formats: p.study_formats,
    languages: p.languages,
    duration_years: p.duration_years,
    is_active: Boolean(p.is_active),
    accepting_applications: Boolean(p.accepting_applications),
    data_verified: Boolean(p.data_verified),
    notes: p.notes,
    official_name_ru: p.official_name_ru || null,
    official_url: p.official_url || null,
    entrance_exam: p.entrance_exam || null,
    latest_published: p.history || null,
    combination_ids: p.combination_ids,
    combinations: p.combinations,
    rule: p.rule
      ? {
          admission_year: p.rule.admission_year,
          min_total_score: p.rule.min_total_score,
          min_profile_score: p.rule.min_profile_score,
          extra_requirements: p.rule.extra_requirements,
          grant_available: p.rule.grant_available,
          grant_quota: p.rule.grant_quota,
          grant_reference_score: p.rule.grant_reference_score,
          paid_available: Boolean(p.rule.paid_available),
          paid_min_score: p.rule.paid_min_score,
          tuition_amount: p.rule.verified ? p.rule.tuition_amount : null,
          tuition_amount_unverified: p.rule.verified ? null : p.rule.tuition_amount,
          tuition_currency: p.rule.tuition_currency,
          tuition_year: p.rule.tuition_year,
          verified: Boolean(p.rule.verified),
          grant_min_score: p.rule.grant_min_score ?? null,
          data_status: p.rule.data_status || (p.rule.verified ? "verified" : "needs_verification"),
          data_status_label: DATA_STATUS_LABELS[p.rule.data_status] || "",
          source_url: p.rule.source_url || null,
          verified_at: p.rule.verified_at || null,
          entrance_exam: p.rule.entrance_exam || null,
          combination_note: p.rule.combination_note || null,
          source_note: p.rule.source_note,
        }
      : null,
  };
}

function publicUnt(u) {
  return {
    total_score: u.total_score,
    subject1_id: u.subject1_id,
    subject2_id: u.subject2_id,
    subject1_name: u.subject1_name,
    subject2_name: u.subject2_name,
    combination_id: u.combination_id,
    history_kz_score: u.history_kz_score,
    math_literacy_score: u.math_literacy_score,
    reading_literacy_score: u.reading_literacy_score,
    profile1_score: u.profile1_score,
    profile2_score: u.profile2_score,
    certificate_number: u.certificate_number,
    test_year: u.test_year,
    status: u.status,
    status_label: { submitted: "Submitted, awaiting verification", verified: "Verified", needs_review: "Correction required", incomplete: "Incomplete" }[u.status] || u.status,
    reviewer_comment: u.reviewer_comment,
    reviewed_at: u.reviewed_at,
    complete: u.complete,
    legacy_import: Boolean(u.legacy_import),
    updated_at: u.updated_at,
  };
}

// Program list for an applicant with compatibility explanation per program.
function programsForApplicant(app) {
  const unt = untResult(app.id);
  const usable = untComplete(unt) ? unt : null;
  return programRows({ year: app.admission_year }).map((p) => {
    const evaluation = evaluateProgram(p, p.rule, usable, { history: p.history });
    return {
      ...publicProgram(p),
      available: Boolean(usable) && evaluation.eligible,
      compatible: evaluation.compatible,
      meets_minimum: evaluation.meetsMinimum,
      unavailable_reasons: usable ? evaluation.reasons : ["Enter your UNT results first to check compatibility."],
      preliminary_outcome: usable ? evaluation.outcome : null,
      // Grant / paid answer for this program and the applicant's score (shown on the program cards).
      outlook: usable ? evaluation.outlook : null,
      category: usable ? evaluation.category : null,
      category_label: usable ? evaluation.category_label : null,
      missing_requirements: evaluation.missing_requirements,
      unverified: evaluation.unverified,
    };
  });
}

// Applicant marks a deadline as done (or not) on their own checklist.
function markDeadline(app, deadlineId, done) {
  const applicable = deadlinesFor(app, null).some((d) => d.id === deadlineId);
  if (!applicable) return false;
  if (done) db.prepare("INSERT OR IGNORE INTO deadline_marks (user_id, deadline_id) VALUES (?, ?)").run(app.user_id, deadlineId);
  else db.prepare("DELETE FROM deadline_marks WHERE user_id = ? AND deadline_id = ?").run(app.user_id, deadlineId);
  return true;
}

module.exports = {
  markDeadline,
  DEADLINE_STATUS_LABELS,
  STATUS_LABELS,
  AUTO_STATUSES,
  LOCKED_STATUSES,
  DOC_STATUS_LABELS,
  TRANSITIONS,
  WorkflowError,
  decisionBlockers,
  withdrawCorrectionIfResolved,
  withdrawBlockers,
  officerTransitions,
  returnForCorrection,
  isLocked,
  isDecided,
  isUnderReview,
  reopenForChange,
  getApplicationForUser,
  getApplication,
  combinationRows,
  programRows,
  programById,
  publicProgram,
  publicUnt,
  requirementsFor,
  documentChecklist,
  documentSummary,
  untResult,
  untComplete,
  sync,
  transition,
  allowedTransitions,
  submissionBlockers,
  applicantView,
  programsForApplicant,
  deadlinesFor,
  sendDeadlineReminders,
  runAllReminders,
  statusHistory,
  formatApplicationNumber,
  publicDocument,
};
