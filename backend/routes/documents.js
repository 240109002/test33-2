const express = require("express");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const multer = require("multer");
const docAi = require("../lib/doc-ai");
const docChecks = require("../lib/doc-checks");
const db = require("../db");
const workflow = require("../lib/workflow");
const { requireAuth, requireRole } = require("../middleware/auth");
const v = require("../lib/validators");
const { repairMojibake } = require("../lib/filenames");

const router = express.Router();
router.use(requireAuth);

// Private storage outside the public frontend folder. Files are only served through
// the authenticated /api/documents/:id/file endpoint below.
const uploadDir = process.env.UPLOAD_DIR ? path.resolve(__dirname, "..", process.env.UPLOAD_DIR) : path.join(__dirname, "..", "data", "uploads");
fs.mkdirSync(uploadDir, { recursive: true });

const TYPES = {
  pdf: { mime: "application/pdf", ext: ".pdf", extensions: [".pdf"], magic: (b) => b.subarray(0, 5).toString("latin1") === "%PDF-" },
  jpg: { mime: "image/jpeg", ext: ".jpg", extensions: [".jpg", ".jpeg"], magic: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  png: { mime: "image/png", ext: ".png", extensions: [".png"], magic: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
};
const MIN_BYTES = 200;

function detectType(buffer) {
  return Object.entries(TYPES).find(([, t]) => t.magic(buffer))?.[0] || null;
}

function safeOriginalName(name) {
  // Browsers send the file name as UTF-8; repairMojibake also covers clients whose name arrives Latin-1 decoded.
  const base = path.basename(repairMojibake(String(name || "document"))).replace(/[\u0000-\u001f<>:"/\\|?*]+/g, "_").trim();
  return (base || "document").slice(0, 150);
}

function storedPath(fileName) {
  // path.basename prevents path traversal even if a database value were tampered with.
  return path.join(uploadDir, path.basename(String(fileName || "")));
}

// multer with the size limit currently configured by the administrator.
function receiveFile(req, res) {
  const maxMb = db.getSettings().max_upload_mb || 10;
  const upload = multer({ storage: multer.memoryStorage(), defParamCharset: "utf8", limits: { fileSize: maxMb * 1024 * 1024, files: 1, fields: 10 } }).single("file");
  return new Promise((resolve) => {
    upload(req, res, (error) => {
      if (!error) return resolve(true);
      if (error.code === "LIMIT_FILE_SIZE") res.status(413).json({ error: `File exceeds the ${maxMb} MB limit.` });
      else if (error instanceof multer.MulterError) res.status(400).json({ error: "The upload could not be processed. Please choose one file and try again." });
      else res.status(400).json({ error: "The upload could not be processed." });
      resolve(false);
    });
  });
}

function loadDocWithOwner(id) {
  return db
    .prepare("SELECT d.*, a.user_id, a.id AS app_id FROM documents d JOIN applications a ON a.id = d.application_id WHERE d.id = ?")
    .get(v.toInt(id));
}

// The applicant's current files with their SHA-256 (older rows are hashed once from the stored file).
function currentFiles(applicationId) {
  const rows = db.prepare("SELECT id, requirement_id, doc_type, status, file_path, sha256 FROM documents WHERE application_id = ? AND is_current = 1").all(applicationId);
  for (const row of rows) {
    if (row.sha256 || !row.file_path) continue;
    try {
      row.sha256 = docChecks.sha256(fs.readFileSync(storedPath(row.file_path)));
      db.prepare("UPDATE documents SET sha256 = ? WHERE id = ?").run(row.sha256, row.id);
    } catch {
      /* file missing on disk: nothing to compare */
    }
  }
  return rows;
}

function isStaff(user) {
  return user.role === "officer" || user.role === "admin";
}

// ---------- Applicant ----------
router.get("/", requireRole("applicant"), async (req, res) => {
  const app = workflow.getApplicationForUser(req.user.id);
  const checklist = workflow.documentChecklist(app);
  const s = db.getSettings();
  res.set("Cache-Control", "no-store");
  res.json({
    checklist,
    summary: workflow.documentSummary(checklist),
    locked: workflow.isDecided(app) || !s.applications_open,
    max_upload_mb: s.max_upload_mb,
    accepted_formats: ["PDF", "JPG", "JPEG", "PNG"],
    ai_check: await docAi.info(),
    // Legacy response fields kept for older clients.
    documents: checklist.filter((i) => i.document).map((i) => i.document),
    required_documents: checklist.filter((i) => i.is_required).map((i) => i.name),
  });
});

router.post("/upload", requireRole("applicant"), (req, res, next) => handleUpload(req, res).catch(next));

async function handleUpload(req, res) {
  if (!(await receiveFile(req, res))) return;
  const app = workflow.getApplicationForUser(req.user.id);
  const settings = db.getSettings();
  if (!settings.applications_open) return res.status(409).json({ error: "Applications are closed, so documents cannot be changed right now." });
  if (!req.file) return res.status(400).json({ error: "Choose a file to upload." });

  // Requirement by id (new clients) or by name (legacy doc_type).
  const checklist = workflow.documentChecklist(app);
  const reqId = v.toInt(req.body.requirement_id);
  const item = checklist.find((i) => (Number.isInteger(reqId) ? i.requirement_id === reqId : i.name === req.body.doc_type) && i.source !== "legacy");
  if (!item) return res.status(400).json({ error: "Select a document type from your checklist." });
  if (!item.can_upload) {
    if (workflow.isDecided(app)) return res.status(409).json({ error: "A decision has been made on your application, so documents cannot be changed any more." });
    return res.status(409).json({ error: item.status === "approved" ? `"${item.name}" is already approved and cannot be replaced.` : `"${item.name}" cannot be uploaded right now.` });
  }

  const buffer = req.file.buffer;
  const extension = path.extname(req.file.originalname || "").toLowerCase();
  const detected = detectType(buffer);
  const requirement = db.prepare("SELECT * FROM document_requirements WHERE id = ?").get(item.requirement_id);
  const allowed = String(requirement.accepted_formats || "pdf,jpg,jpeg,png").split(",").map((x) => x.trim().toLowerCase());
  if (!Object.values(TYPES).some((t) => t.extensions.includes(extension))) {
    return res.status(400).json({ error: "File type not allowed. Upload a PDF, JPG, JPEG or PNG file." });
  }
  if (!detected || !TYPES[detected].extensions.includes(extension)) {
    return res.status(400).json({ error: "The file content is not a valid PDF, JPG or PNG, or does not match its extension. Please upload the original file." });
  }
  if (!allowed.some((fmt) => TYPES[detected].extensions.includes(`.${fmt}`))) {
    return res.status(400).json({ error: `"${item.name}" must be uploaded as: ${allowed.join(", ").toUpperCase()}.` });
  }
  if (buffer.length < MIN_BYTES) return res.status(400).json({ error: "The file looks empty or damaged. Please check it and try again." });

  // Instant checks without AI: complete file, readable size, no password, not a file uploaded twice.
  const hash = docChecks.sha256(buffer);
  const current = currentFiles(app.id);
  const basic = docChecks.run({
    buffer,
    type: detected,
    code: requirement.code,
    others: current.filter((d) => d.requirement_id !== item.requirement_id).map((d) => ({ name: d.doc_type, sha256: d.sha256 })),
    previous: current.find((d) => d.requirement_id === item.requirement_id) || null,
  });
  if (basic) return res.status(400).json({ error: basic.error, code: "BASIC_CHECK", check: basic.check });

  // Optional AI check that this is the right kind of document and the applicant's own. A doubtful result is
  // shown to the applicant first; "Upload anyway" sends ai_override=1 and the file is saved with the warning
  // for the officer. A clear pass is approved automatically when the administrator allows it.
  const applicant = db.prepare("SELECT first_name, last_name, middle_name, iin FROM users WHERE id = ?").get(req.user.id) || {};
  const ai = await docAi.check({ code: requirement.code, buffer, mime: TYPES[detected].mime, applicant });
  const override = String(req.body.ai_override || "") === "1";
  const autoApprove = Boolean(ai.auto_approve && settings.ai_auto_approve && !ai.block);
  if (ai.block && !override) {
    const kind = docAi.KINDS[requirement.code];
    return res.status(422).json({
      error:
        ai.status === "unreadable"
          ? `The file is hard to read, so we could not confirm it is ${kind.label}.`
          : ai.status === "wrong_person"
            ? "The name or IIN on this document does not match your profile."
            : `This file does not look like ${kind.label}.`,
      code: "AI_CHECK_FAILED",
      ai: { status: ai.status, reason: ai.reason, detected: ai.detected },
      can_override: true,
    });
  }

  const storedName = `${crypto.randomUUID()}${TYPES[detected].ext}`;
  fs.writeFileSync(storedPath(storedName), buffer, { flag: "wx", mode: 0o600 });

  let docId;
  try {
    docId = db.transaction(() => {
      const previous = db.prepare("SELECT * FROM documents WHERE application_id = ? AND requirement_id = ? AND is_current = 1").get(app.id, item.requirement_id);
      if (previous) db.prepare("UPDATE documents SET is_current = 0, updated_at = datetime('now') WHERE id = ?").run(previous.id);
      const info = db
        .prepare(
          `INSERT INTO documents (application_id, doc_type, file_name, file_path, status, requirement_id, mime_type, size_bytes, version, is_current, updated_at,
             ai_status, ai_reason, ai_detected, ai_overridden, ai_model, ai_checked_at, sha256)
           VALUES (?, ?, ?, ?, 'under_review', ?, ?, ?, ?, 1, datetime('now'), ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(app.id, item.name, safeOriginalName(req.file.originalname), storedName, item.requirement_id, TYPES[detected].mime, buffer.length, previous ? previous.version + 1 : 1,
          ai.status, ai.reason, ai.detected, ai.block ? 1 : 0, ai.model, ai.checked_at, hash);
      db.prepare("INSERT INTO document_reviews (document_id, action, from_status, to_status, actor_id, actor_role, comment) VALUES (?, ?, ?, 'under_review', ?, 'applicant', ?)").run(
        info.lastInsertRowid,
        previous ? "replaced" : "uploaded",
        previous ? previous.status : null,
        req.user.id,
        previous ? `Replaces version ${previous.version}` : null
      );
      if (autoApprove) {
        db.prepare("UPDATE documents SET status = 'approved', ai_auto_decided = 1, reviewed_at = datetime('now') WHERE id = ?").run(info.lastInsertRowid);
        db.prepare("INSERT INTO document_reviews (document_id, action, from_status, to_status, actor_role, comment) VALUES (?, 'approve', 'under_review', 'approved', 'ai', ?)").run(
          info.lastInsertRowid,
          `Approved automatically by the AI check${ai.reason ? `: ${ai.reason}` : "."}`
        );
      }
      return info.lastInsertRowid;
    })();
  } catch (error) {
    fs.unlink(storedPath(storedName), () => {});
    throw error;
  }

  if (autoApprove) {
    db.notify(req.user.id, `Your document "${item.name}" was checked automatically and approved. The admissions office can still review it.`, {
      type: "success",
      title: "Document approved",
      link: "/dashboard.html#/documents",
      category: "documents",
    });
  } else {
    db.notify(req.user.id, ai.block
      ? `"${item.name}" uploaded although the automatic check had doubts (${ai.reason || ai.status}). The admissions office will look at it.`
      : `"${item.name}" uploaded. Document validation passed and it was sent to the admissions office for review.`, {
      type: "success",
      title: "Document uploaded",
      link: "/dashboard.html#/documents",
      category: "documents",
    });
  }
  const before = workflow.documentSummary(checklist);
  const state = workflow.sync(app.id, req.user);
  const after = workflow.documentSummary(state.checklist);
  if (before.missing > 0 && after.missing === 0) {
    db.notify(req.user.id, "All required documents are uploaded. Next step: enter your UNT results.", { type: "success", title: "Documents complete", link: "/dashboard.html#/unt", category: "documents" });
  }
  res.status(201).json({
    id: docId,
    status: autoApprove ? "approved" : "under_review",
    message: autoApprove
      ? "The AI check confirmed the document, so it was approved automatically."
      : ai.block
      ? "Uploaded with the warning from the automatic check. The admissions office will look at it."
      : ai.status === "passed"
        ? "Document validation passed and the AI check confirmed the document type. The file was sent to the admissions office for review."
        : "Document validation passed. The file was sent to the admissions office for review.",
    ai_check: { status: ai.status, reason: ai.reason, detected: ai.detected, overridden: ai.block, auto_approved: autoApprove },
    checklist: state.checklist,
  });
}

// An applicant may delete a file only while it has never been reviewed.
router.delete("/:id", requireRole("applicant"), (req, res) => {
  const doc = loadDocWithOwner(req.params.id);
  if (!doc || doc.user_id !== req.user.id) return res.status(404).json({ error: "Document not found." });
  const app = workflow.getApplication(doc.app_id);
  if (workflow.isLocked(app)) return res.status(409).json({ error: "Your application has been submitted, so a file can be replaced but not deleted." });
  if (!doc.is_current || doc.status !== "under_review" || doc.reviewed_by) {
    return res.status(400).json({ error: "Only a file that has not been reviewed yet can be deleted. Use “Replace file” instead." });
  }
  db.transaction(() => {
    db.prepare("DELETE FROM documents WHERE id = ?").run(doc.id);
    const previous = db.prepare("SELECT id FROM documents WHERE application_id = ? AND requirement_id = ? ORDER BY id DESC LIMIT 1").get(doc.application_id, doc.requirement_id);
    if (previous) db.prepare("UPDATE documents SET is_current = 1 WHERE id = ?").run(previous.id);
  })();
  if (doc.file_path) fs.unlink(storedPath(doc.file_path), () => {});
  workflow.sync(doc.app_id, req.user);
  res.json({ ok: true });
});

// ---------- Owner or staff ----------
router.get("/:id/file", (req, res) => {
  const doc = loadDocWithOwner(req.params.id);
  if (!doc || (!isStaff(req.user) && doc.user_id !== req.user.id)) return res.status(404).json({ error: "Document not found." });
  if (!doc.file_path) return res.status(404).json({ error: "File not found." });
  const full = storedPath(doc.file_path);
  if (!fs.existsSync(full)) return res.status(404).json({ error: "The file is no longer on the server." });
  const ext = path.extname(full).toLowerCase();
  const mime = doc.mime_type || { ".pdf": "application/pdf", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png" }[ext] || "application/octet-stream";
  res.set("Content-Type", mime);
  res.set("X-Content-Type-Options", "nosniff");
  res.set("Cache-Control", "private, no-store");
  res.set("Content-Security-Policy", "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox");
  const safeName = String(doc.file_name || "document").replace(/[^\w.\- ]+/g, "_");
  res.set("Content-Disposition", `${req.query.download ? "attachment" : "inline"}; filename="${safeName}"`);
  if (isStaff(req.user)) db.audit(req, "document_file_opened", "document", doc.id);
  fs.createReadStream(full).pipe(res);
});

router.get("/:id/history", (req, res) => {
  const doc = loadDocWithOwner(req.params.id);
  if (!doc || (!isStaff(req.user) && doc.user_id !== req.user.id)) return res.status(404).json({ error: "Document not found." });
  const versions = db
    .prepare("SELECT id, file_name, status, reviewer_comment, uploaded_at, reviewed_at, version, is_current, ai_status, ai_reason, ai_detected, ai_overridden, ai_auto_decided FROM documents WHERE application_id = ? AND requirement_id = ? ORDER BY id DESC")
    .all(doc.application_id, doc.requirement_id);
  const reviews = db
    .prepare(
      `SELECT r.document_id, r.action, r.from_status, r.to_status, r.comment, r.actor_role, r.created_at FROM document_reviews r
       WHERE r.document_id IN (SELECT id FROM documents WHERE application_id = ? AND requirement_id = ?) ORDER BY r.id DESC`
    )
    .all(doc.application_id, doc.requirement_id);
  res.json({ versions, reviews });
});

// ---------- Staff review ----------
const ACTIONS = {
  approve: { to: "approved", comment: false, verb: "approved" },
  request_correction: { to: "correction_required", comment: true, verb: "needs correction" },
  reject: { to: "rejected", comment: true, verb: "was rejected" },
};
const LEGACY_STATUS_TO_ACTION = { approved: "approve", rejected: "reject", correction_required: "request_correction" };

router.patch("/:id", requireRole("officer", "admin"), (req, res) => {
  const action = req.body?.action || LEGACY_STATUS_TO_ACTION[req.body?.status];
  const rule = ACTIONS[action];
  if (!rule) return res.status(400).json({ error: "Choose approve, request_correction or reject." });
  const comment = v.cleanText(req.body?.comment, 1000);
  if (rule.comment && !comment) return res.status(400).json({ error: "Please write a comment so the applicant knows what to fix.", errors: { comment: "A comment is required" } });
  const doc = loadDocWithOwner(req.params.id);
  if (!doc) return res.status(404).json({ error: "Document not found." });
  if (!doc.is_current) return res.status(409).json({ error: "This file was replaced by a newer version. Review the current version instead." });

  db.transaction(() => {
    db.prepare("UPDATE documents SET status = ?, reviewer_comment = ?, reviewed_by = ?, ai_auto_decided = 0, reviewed_at = datetime('now'), updated_at = datetime('now') WHERE id = ?").run(
      rule.to,
      comment || null,
      req.user.id,
      doc.id
    );
    db.prepare("INSERT INTO document_reviews (document_id, action, from_status, to_status, comment, actor_id, actor_role) VALUES (?, ?, ?, ?, ?, ?, ?)").run(
      doc.id,
      action,
      doc.status,
      rule.to,
      comment || null,
      req.user.id,
      req.user.role
    );
  })();
  const message =
    action === "approve" ? `Your document "${doc.doc_type}" was approved.` : `Your document "${doc.doc_type}" ${rule.verb}: ${comment} Please upload a corrected file on the Documents page.`;
  db.notify(doc.user_id, message, { type: action === "approve" ? "success" : "action", title: action === "approve" ? "Document approved" : "Document needs correction", link: "/dashboard.html#/documents", category: "documents" });
  db.audit(req, `document_${action}`, "document", doc.id, { comment: comment || undefined, application_id: doc.app_id });
  if (action !== "approve") workflow.returnForCorrection(doc.app_id, req.user, `${doc.doc_type}: ${comment}`);
  else workflow.withdrawCorrectionIfResolved(doc.app_id, req.user);
  workflow.sync(doc.app_id, req.user);
  res.json({ ok: true, status: rule.to });
});

router.get("/stats", requireRole("officer", "admin"), (req, res) => {
  const count = (status) => db.prepare("SELECT COUNT(*) c FROM documents WHERE is_current = 1 AND status = ?").get(status).c;
  res.json({
    totalApplications: db.prepare("SELECT COUNT(*) c FROM applications").get().c,
    pending: count("under_review"),
    approved: count("approved"),
    rejected: count("rejected") + count("correction_required"),
    correction_required: count("correction_required"),
  });
});

// Legacy list used by the v1 officer page (current documents only).
router.get("/all", requireRole("officer", "admin"), (req, res) => {
  res.json(
    db
      .prepare(
        `SELECT d.id, d.doc_type, d.file_name, d.status, d.reviewer_comment, d.uploaded_at, a.id AS application_id, a.ent_score,
                u.first_name, u.last_name, u.iin, u.email
         FROM documents d JOIN applications a ON a.id = d.application_id JOIN users u ON u.id = a.user_id
         WHERE d.is_current = 1 ORDER BY d.uploaded_at DESC LIMIT 500`
      )
      .all()
  );
});

router.patch("/application/:appId/ent-score", requireRole("officer", "admin"), (req, res) => {
  res.status(410).json({ error: "Scores are no longer overwritten by officers. Use the UNT review in the officer workspace (verify or request a correction)." });
});

module.exports = router;
module.exports.uploadDir = uploadDir;
