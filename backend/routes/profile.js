const express = require("express");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const multer = require("multer");
const bcrypt = require("bcryptjs");
const db = require("../db");
const { requireAuth, signToken, startSession } = require("../middleware/auth");
const v = require("../lib/validators");
const mailer = require("../lib/mailer");
const notifyMail = require("../lib/notify-mail");
const codes = require("../lib/codes");
const { createLimiter } = require("../lib/rateLimit");

const router = express.Router();
router.use(requireAuth);

// Profile photos are private like documents: stored outside the public folder and served only to their owner.
const uploadDir = process.env.UPLOAD_DIR ? path.resolve(__dirname, "..", process.env.UPLOAD_DIR) : path.join(__dirname, "..", "data", "uploads");
const avatarDir = path.join(uploadDir, "avatars");
fs.mkdirSync(avatarDir, { recursive: true });
const AVATAR_MAX_BYTES = 2 * 1024 * 1024;
const AVATAR_TYPES = {
  jpg: { mime: "image/jpeg", ext: ".jpg", magic: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  png: { mime: "image/png", ext: ".png", magic: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
};
const avatarPath = (name) => path.join(avatarDir, path.basename(String(name || "")));

// Preferences the user can set. Anything else is ignored. (Interface preferences only.)
const THEMES = ["light", "dark", "system"];
const TEXT_SIZES = ["normal", "large"];
const START_PAGES = ["overview", "documents", "unt", "program", "application", "notifications"];
const DEFAULT_PREFERENCES = { theme: "light", text_size: "normal", start_page: "overview" };

function readPreferences(raw) {
  let saved = {};
  try {
    saved = JSON.parse(raw || "{}") || {};
  } catch {
    saved = {};
  }
  return {
    theme: THEMES.includes(saved.theme) ? saved.theme : DEFAULT_PREFERENCES.theme,
    text_size: TEXT_SIZES.includes(saved.text_size) ? saved.text_size : DEFAULT_PREFERENCES.text_size,
    start_page: START_PAGES.includes(saved.start_page) ? saved.start_page : DEFAULT_PREFERENCES.start_page,
  };
}

// Identity verification comes from the admissions office approving the identity document.
// Nothing is marked verified automatically.
function verificationStatus(user) {
  if (user.role !== "applicant") return { status: "staff", label: "Staff account created by an administrator" };
  const doc = db
    .prepare(
      `SELECT d.status FROM documents d JOIN applications a ON a.id = d.application_id
       JOIN document_requirements r ON r.id = d.requirement_id
       WHERE a.user_id = ? AND r.code = 'identity' AND d.is_current = 1 ORDER BY d.id DESC LIMIT 1`
    )
    .get(user.id);
  if (!doc) return { status: "not_started", label: "Not verified: upload your identity document on the Documents page" };
  if (doc.status === "approved") return { status: "verified", label: "Identity verified by the admissions office" };
  if (doc.status === "correction_required" || doc.status === "rejected") return { status: "action_needed", label: "Identity document needs correction" };
  return { status: "pending", label: "Identity document is waiting for review" };
}

function publicProfile(user) {
  return {
    id: user.id,
    iin: user.iin,
    iin_masked: v.maskIin(user.iin),
    email: user.email,
    phone: user.phone,
    first_name: user.first_name,
    last_name: user.last_name,
    middle_name: user.middle_name,
    full_name: v.displayName(user),
    legacy_full_name: user.name_needs_review ? user.full_name : undefined,
    name_needs_review: Boolean(user.name_needs_review),
    role: user.role,
    created_at: user.created_at,
    verification: verificationStatus(user),
    preferences: readPreferences(user.preferences),
    pending_email: pendingEmail(user.id),
    email_change_available: mailer.isConfigured(),
    has_avatar: Boolean(user.avatar_file),
    avatar_version: user.avatar_file ? user.avatar_updated_at || "1" : null,
  };
}

// The email change waiting for its code, if any.
function pendingEmail(userId) {
  const row = db
    .prepare("SELECT new_email, expires_at, attempts FROM email_changes WHERE user_id = ? AND status = 'pending' AND expires_at > datetime('now') ORDER BY id DESC LIMIT 1")
    .get(userId);
  return row && row.attempts < codes.ATTEMPTS ? { email: row.new_email, expires_at: row.expires_at } : null;
}

function loadUser(id) {
  return db.prepare("SELECT * FROM users WHERE id = ?").get(id);
}

router.get("/", (req, res) => {
  const user = loadUser(req.user.id);
  if (!user) return res.status(404).json({ error: "Account not found." });
  res.set("Cache-Control", "no-store");
  res.json(publicProfile(user));
});

router.put("/", (req, res) => {
  const user = loadUser(req.user.id);
  if (!user) return res.status(404).json({ error: "Account not found." });
  const body = req.body || {};
  const first = v.normalizeName(body.first_name ?? user.first_name);
  const last = v.normalizeName(body.last_name ?? user.last_name);
  const middle = v.normalizeName(body.middle_name ?? user.middle_name) || null;
  // The email changes only through POST /email + code; an unchanged email may still be sent along.
  const email = user.email;
  const phone = body.phone === undefined ? user.phone : v.normalizePhone(body.phone);

  const errors = {};
  const put = (key, msg) => {
    if (msg) errors[key] = msg;
  };
  put("first_name", v.nameError(first, "First name"));
  put("last_name", v.nameError(last, "Last name"));
  put("middle_name", v.nameError(middle, "Middle name", { required: false }));
  if (body.email !== undefined && v.normalizeEmail(body.email) !== user.email) {
    errors.email = "To change your email use Change email: we send a code to the new address first.";
  }
  // Older accounts may have a phone in another format; only check it when it changes.
  if (phone !== user.phone) put("phone", v.phoneError(phone));
  if (Object.keys(errors).length) return res.status(400).json({ error: "Please fix the highlighted fields.", errors });

  db.prepare(
    `UPDATE users SET first_name = ?, last_name = ?, middle_name = ?, full_name = ?, email = ?, phone = ?,
     name_needs_review = 0, updated_at = datetime('now') WHERE id = ?`
  ).run(first, last, middle, [first, middle, last].filter(Boolean).join(" "), email, phone, user.id);
  res.json(publicProfile(loadUser(user.id)));
});

router.put("/password", (req, res) => {
  const user = loadUser(req.user.id);
  if (!user) return res.status(404).json({ error: "Account not found." });
  const { current_password = "", new_password = "", confirm_password = "" } = req.body || {};
  const errors = {};
  if (!current_password) errors.current_password = "Current password is required";
  else if (!bcrypt.compareSync(String(current_password), user.password_hash)) errors.current_password = "Current password is incorrect";
  const pwError = v.passwordError(new_password);
  if (pwError) errors.new_password = pwError;
  else if (current_password && new_password === current_password) errors.new_password = "Choose a password different from the current one";
  if (!confirm_password) errors.confirm_password = "Confirm the new password";
  else if (confirm_password !== new_password) errors.confirm_password = "Passwords do not match";
  if (Object.keys(errors).length) return res.status(400).json({ error: "Please fix the highlighted fields.", errors });

  // Changing the password signs out other devices; this device gets a fresh token for its session.
  db.transaction(() => {
    db.prepare("UPDATE users SET password_hash = ?, token_version = token_version + 1, updated_at = datetime('now') WHERE id = ?").run(bcrypt.hashSync(new_password, 10), user.id);
    db.prepare("UPDATE user_sessions SET revoked_at = datetime('now') WHERE user_id = ? AND revoked_at IS NULL AND id IS NOT ?").run(user.id, req.user.sessionId);
  })();
  const fresh = loadUser(user.id);
  res.json({ ok: true, token: req.user.sid ? signToken(fresh, req.user.sid) : startSession(fresh, req) });
});

router.put("/preferences", (req, res) => {
  const user = loadUser(req.user.id);
  if (!user) return res.status(404).json({ error: "Account not found." });
  const current = readPreferences(user.preferences);
  const body = req.body || {};
  const next = {
    theme: THEMES.includes(body.theme) ? body.theme : current.theme,
    text_size: TEXT_SIZES.includes(body.text_size) ? body.text_size : current.text_size,
    start_page: START_PAGES.includes(body.start_page) ? body.start_page : current.start_page,
  };
  db.prepare("UPDATE users SET preferences = ? WHERE id = ?").run(JSON.stringify({ ...rawPreferences(user.preferences), ...next }), user.id);
  res.json({ preferences: next });
});

// ---------- Email copies of notifications, per category ----------
function rawPreferences(raw) {
  try {
    const value = JSON.parse(raw || "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}
function emailNotificationState(user) {
  const prefs = notifyMail.readEmailPrefs(user.preferences);
  return {
    available: mailer.isConfigured(),
    email: mailer.maskEmail(user.email),
    categories: Object.entries(notifyMail.CATEGORIES).map(([key, c]) => ({ key, label: c.label, hint: c.hint, on: prefs[key] })),
  };
}
router.get("/email-notifications", (req, res) => {
  const user = loadUser(req.user.id);
  if (!user) return res.status(404).json({ error: "Account not found." });
  res.json(emailNotificationState(user));
});
router.put("/email-notifications", (req, res) => {
  const user = loadUser(req.user.id);
  if (!user) return res.status(404).json({ error: "Account not found." });
  const body = req.body || {};
  const current = notifyMail.readEmailPrefs(user.preferences);
  const next = {};
  for (const key of Object.keys(notifyMail.CATEGORIES)) {
    if (body[key] !== undefined && typeof body[key] !== "boolean") return res.status(400).json({ error: `"${key}" must be true or false.` });
    next[key] = body[key] === undefined ? current[key] : body[key];
  }
  db.prepare("UPDATE users SET preferences = ? WHERE id = ?").run(JSON.stringify({ ...rawPreferences(user.preferences), email_notifications: next }), user.id);
  res.json(emailNotificationState(loadUser(user.id)));
});

// ---------- Email change, confirmed by a code sent to the new address ----------
const EMAIL_CODE_MINUTES = 15;
const emailLimiter = createLimiter({ windowMs: 15 * 60_000, limit: 6, message: "Too many email change requests. Please try again later." });
const confirmLimiter = createLimiter({ windowMs: 15 * 60_000, limit: 20, message: "Too many attempts. Please try again later." });
const CODE_ERROR = `This code is wrong or has expired. After ${codes.ATTEMPTS} wrong tries the code stops working: then send a new one.`;

function emailChangeMail(user, code) {
  const name = v.displayName(user) || "applicant";
  const spaced = `${code.slice(0, 3)} ${code.slice(3)}`;
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const text = [
    `Hello, ${name}!`,
    "",
    "You asked to use this address for your SDU Smart Enrollment account.",
    "Enter this code on your Profile page to confirm it:",
    "",
    `    ${code}`,
    "",
    `The code works once and expires in ${EMAIL_CODE_MINUTES} minutes. Never share it with anyone.`,
    "If you did not ask for this, ignore this email: nothing changes.",
    "",
    "SDU Smart Enrollment",
  ].join("\n");
  const html = `<!doctype html><html><body style="margin:0;background:#f1f2f8;font-family:Arial,Helvetica,sans-serif;color:#151842">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:12px;overflow:hidden">
<tr><td style="background:#151842;color:#ffffff;padding:20px 28px;font-size:18px;font-weight:bold">SDU Smart Enrollment</td></tr>
<tr><td style="padding:28px">
<p style="margin:0 0 14px;font-size:16px">Hello, ${esc(name)}!</p>
<p style="margin:0 0 14px;font-size:15px;line-height:1.5">You asked to use this address for your SDU Smart Enrollment account. Enter this code on your <b>Profile</b> page to confirm it:</p>
<p style="margin:24px 0;text-align:center"><span style="display:inline-block;background:#fff4e8;border:1px solid #f6c48f;color:#151842;font-size:32px;font-weight:bold;letter-spacing:8px;padding:14px 24px;border-radius:10px;font-family:'Courier New',monospace">${esc(spaced)}</span></p>
<p style="margin:0 0 14px;font-size:13px;line-height:1.5;color:#5b6077">The code works once and expires in ${EMAIL_CODE_MINUTES} minutes. Never share it with anyone.</p>
<p style="margin:0;font-size:13px;line-height:1.5;color:#5b6077">If you did not ask for this, ignore this email: nothing changes.</p>
</td></tr></table></td></tr></table></body></html>`;
  return { subject: `${code} is your code to confirm your new SDU Smart Enrollment email`, text, html };
}

function emailChangedNotice(user, newEmail) {
  const name = v.displayName(user) || "applicant";
  const masked = mailer.maskEmail(newEmail);
  return {
    subject: "Your SDU Smart Enrollment email was changed",
    text: [
      `Hello, ${name}!`,
      "",
      `The email of your SDU Smart Enrollment account was changed to ${masked}.`,
      "From now on notifications and password reset codes go to the new address.",
      "",
      "If this was not you, contact the SDU admissions office at once.",
      "",
      "SDU Smart Enrollment",
    ].join("\n"),
  };
}

// Step 1: check the password and the new address, then email a code to the new address.
router.post("/email", emailLimiter, async (req, res) => {
  const user = loadUser(req.user.id);
  if (!user) return res.status(404).json({ error: "Account not found." });
  const newEmail = v.normalizeEmail(req.body?.new_email);
  const password = String(req.body?.password || "");
  const errors = {};
  const emailError = v.emailError(newEmail);
  if (emailError) errors.new_email = emailError;
  else if (newEmail === user.email) errors.new_email = "This is already your email";
  else if (db.prepare("SELECT 1 FROM users WHERE email = ? AND id <> ?").get(newEmail, user.id)) errors.new_email = "This email is already registered";
  if (!password) errors.password = "Enter your current password";
  else if (!bcrypt.compareSync(password, user.password_hash)) errors.password = "Current password is incorrect";
  if (Object.keys(errors).length) return res.status(400).json({ error: "Please fix the highlighted fields.", errors });
  if (!mailer.isConfigured()) {
    return res.status(503).json({
      error: "Email sending is not set up on this server, so a new address cannot be confirmed. Please ask the admissions office to change it.",
    });
  }
  // At most one code a minute per account.
  const recent = db
    .prepare("SELECT new_email FROM email_changes WHERE user_id = ? AND status = 'pending' AND created_at > datetime('now', '-60 seconds') ORDER BY id DESC LIMIT 1")
    .get(user.id);
  if (recent) return res.status(429).json({ error: "A code was sent less than a minute ago. Please wait a moment before asking for a new one." });

  const code = codes.newCode();
  const id = db.transaction(() => {
    db.prepare("UPDATE email_changes SET status = 'superseded' WHERE user_id = ? AND status = 'pending'").run(user.id);
    return db
      .prepare(`INSERT INTO email_changes (user_id, new_email, code_hash, expires_at) VALUES (?, ?, ?, datetime('now', '+${EMAIL_CODE_MINUTES} minutes'))`)
      .run(user.id, newEmail, codes.hashCode(code)).lastInsertRowid;
  })();
  try {
    await mailer.sendMail({ to: newEmail, ...emailChangeMail(user, code) });
  } catch (error) {
    db.prepare("UPDATE email_changes SET status = 'failed' WHERE id = ?").run(id);
    console.error(`[mail] Could not send the email change code: ${error.message}`);
    return res.status(502).json({ error: "We could not send an email to this address. Check it and try again." });
  }
  db.audit(req, "email_change_requested", "user", user.id, JSON.stringify({ to: mailer.maskEmail(newEmail) }));
  res.json({ ok: true, pending_email: pendingEmail(user.id), minutes: EMAIL_CODE_MINUTES });
});

// Step 2: the code from the new mailbox. Only now the address changes.
router.post("/email/confirm", confirmLimiter, (req, res) => {
  const user = loadUser(req.user.id);
  if (!user) return res.status(404).json({ error: "Account not found." });
  const code = codes.cleanCode(req.body?.code);
  if (!/^\d{6}$/.test(code)) return res.status(400).json({ error: "Enter the 6-digit code from the email.", errors: { code: "Enter the 6-digit code from the email" } });
  const row = db.prepare("SELECT * FROM email_changes WHERE user_id = ? AND status = 'pending' ORDER BY id DESC LIMIT 1").get(user.id);
  if (!row || codes.isExpired(row.expires_at) || row.attempts >= codes.ATTEMPTS) return res.status(400).json({ error: CODE_ERROR, errors: { code: CODE_ERROR } });
  if (!codes.codeMatches(row.code_hash, code)) {
    db.prepare(`UPDATE email_changes SET attempts = attempts + 1, status = CASE WHEN attempts + 1 >= ${codes.ATTEMPTS} THEN 'locked' ELSE status END WHERE id = ?`).run(row.id);
    return res.status(400).json({ error: CODE_ERROR, errors: { code: CODE_ERROR } });
  }
  if (db.prepare("SELECT 1 FROM users WHERE email = ? AND id <> ?").get(row.new_email, user.id)) {
    db.prepare("UPDATE email_changes SET status = 'failed' WHERE id = ?").run(row.id);
    return res.status(409).json({ error: "This email was registered by another account meanwhile. Choose another address." });
  }
  const oldEmail = user.email;
  db.transaction(() => {
    db.prepare("UPDATE users SET email = ?, updated_at = datetime('now') WHERE id = ?").run(row.new_email, user.id);
    db.prepare("UPDATE email_changes SET status = 'confirmed', confirmed_at = datetime('now') WHERE id = ?").run(row.id);
    db.notify(user.id, `Your email was changed to ${row.new_email}. Notifications and password reset codes now go there.`, { type: "success", title: "Email changed", link: "/account.html", category: "account" });
  })();
  db.audit(req, "email_changed", "user", user.id, JSON.stringify({ from: mailer.maskEmail(oldEmail), to: mailer.maskEmail(row.new_email) }));
  // Tell the old address, so a stranger cannot quietly take over the account.
  if (oldEmail) {
    mailer.sendMail({ to: oldEmail, ...emailChangedNotice(user, row.new_email) }).catch((error) => console.error(`[mail] Could not send the email-changed notice: ${error.message}`));
  }
  res.json(publicProfile(loadUser(user.id)));
});

router.delete("/email", (req, res) => {
  db.prepare("UPDATE email_changes SET status = 'cancelled' WHERE user_id = ? AND status = 'pending'").run(req.user.id);
  res.json({ ok: true });
});

// ---------- Profile photo ----------
router.get("/avatar", (req, res) => {
  const user = loadUser(req.user.id);
  if (!user || !user.avatar_file) return res.status(404).json({ error: "No profile photo." });
  const full = avatarPath(user.avatar_file);
  if (!fs.existsSync(full)) return res.status(404).json({ error: "No profile photo." });
  res.set("Content-Type", path.extname(full) === ".png" ? "image/png" : "image/jpeg");
  res.set("X-Content-Type-Options", "nosniff");
  res.set("Cache-Control", "private, no-store");
  res.sendFile(full);
});

router.put("/avatar", (req, res) => {
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: AVATAR_MAX_BYTES, files: 1, fields: 0 } }).single("file");
  upload(req, res, (error) => {
    if (error) return res.status(error.code === "LIMIT_FILE_SIZE" ? 413 : 400).json({ error: error.code === "LIMIT_FILE_SIZE" ? "The photo must be 2 MB or smaller." : "The photo could not be processed." });
    if (!req.file) return res.status(400).json({ error: "Choose a photo to upload." });
    const buffer = req.file.buffer;
    const type = Object.values(AVATAR_TYPES).find((t) => t.magic(buffer));
    if (!type || buffer.length < 100) return res.status(400).json({ error: "Upload a JPG or PNG image." });
    const user = loadUser(req.user.id);
    if (!user) return res.status(404).json({ error: "Account not found." });
    const name = `${user.id}-${crypto.randomUUID()}${type.ext}`;
    fs.writeFileSync(avatarPath(name), buffer, { flag: "wx", mode: 0o600 });
    db.prepare("UPDATE users SET avatar_file = ?, avatar_updated_at = datetime('now') WHERE id = ?").run(name, user.id);
    if (user.avatar_file) fs.unlink(avatarPath(user.avatar_file), () => {});
    res.json(publicProfile(loadUser(user.id)));
  });
});

router.delete("/avatar", (req, res) => {
  const user = loadUser(req.user.id);
  if (!user) return res.status(404).json({ error: "Account not found." });
  if (user.avatar_file) {
    db.prepare("UPDATE users SET avatar_file = NULL, avatar_updated_at = datetime('now') WHERE id = ?").run(user.id);
    fs.unlink(avatarPath(user.avatar_file), () => {});
  }
  res.json(publicProfile(loadUser(user.id)));
});

module.exports = router;
