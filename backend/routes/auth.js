const crypto = require("crypto");
const express = require("express");
const bcrypt = require("bcryptjs");
const db = require("../db");
const workflow = require("../lib/workflow");
const { signToken, startSession, requireAuth } = require("../middleware/auth");
const { describeDevice } = require("../lib/device");
const { createLimiter } = require("../lib/rateLimit");
const v = require("../lib/validators");
const mailer = require("../lib/mailer");
const codes = require("../lib/codes");

const router = express.Router();
const DUMMY_HASH = bcrypt.hashSync(crypto.randomBytes(16).toString("hex"), 10);

const checkLimiter = createLimiter({ windowMs: 60_000, limit: 30, message: "Too many availability checks. Please try again in a minute." });
const loginLimiter = createLimiter({ windowMs: 60_000, limit: 10, message: "Too many login attempts. Please try again in 1 minute." });
const registerLimiter = createLimiter({ windowMs: 60 * 60_000, limit: 10, message: "Too many registration attempts from this network. Please try again later." });
const forgotLimiter = createLimiter({ windowMs: 60 * 60_000, limit: 5, message: "Too many password reset requests. Please try again later." });
const resetLimiter = createLimiter({ windowMs: 15 * 60_000, limit: 20, message: "Too many attempts. Please try again later." });

// Never return password hashes, token versions or preferences blobs.
function publicUser(user) {
  return {
    id: user.id,
    iin: user.iin,
    phone: user.phone,
    email: user.email,
    first_name: user.first_name,
    last_name: user.last_name,
    middle_name: user.middle_name,
    full_name: v.displayName(user),
    role: user.role,
    name_needs_review: Boolean(user.name_needs_review),
  };
}

function validateRegistration(body) {
  const errors = {};
  const put = (key, msg) => {
    if (msg) errors[key] = msg;
  };
  put("first_name", v.nameError(body.first_name, "First name"));
  put("last_name", v.nameError(body.last_name, "Last name"));
  put("middle_name", v.nameError(body.middle_name, "Middle name", { required: false }));
  put("iin", v.iinError(body.iin));
  put("phone", v.phoneError(body.phone));
  put("email", v.emailError(body.email));
  put("password", v.passwordError(body.password));
  if (!body.confirm_password) errors.confirm_password = "Please confirm your password";
  else if (body.confirm_password !== body.password) errors.confirm_password = "Passwords do not match";
  return errors;
}

router.get("/check", checkLimiter, (req, res) => {
  const iin = v.normalizeIin(req.query.iin);
  const email = v.normalizeEmail(req.query.email);
  const iinRow = iin ? db.prepare("SELECT id FROM users WHERE iin = ?").get(iin) : null;
  const emailRow = email ? db.prepare("SELECT id FROM users WHERE email = ?").get(email) : null;
  res.set("Cache-Control", "no-store");
  res.json({ iinTaken: Boolean(iinRow), emailTaken: Boolean(emailRow) });
});

router.post("/register", registerLimiter, (req, res) => {
  const body = req.body || {};
  const errors = validateRegistration(body);
  if (Object.keys(errors).length) return res.status(400).json({ error: "Please fix the highlighted fields.", errors });

  const iin = v.normalizeIin(body.iin);
  const email = v.normalizeEmail(body.email);
  const phone = v.normalizePhone(body.phone);
  const first = v.normalizeName(body.first_name);
  const last = v.normalizeName(body.last_name);
  const middle = v.normalizeName(body.middle_name) || null;

  const duplicateErrors = {};
  if (db.prepare("SELECT 1 FROM users WHERE iin = ?").get(iin)) duplicateErrors.iin = "This IIN is already registered";
  if (db.prepare("SELECT 1 FROM users WHERE email = ?").get(email)) duplicateErrors.email = "This email is already registered";
  if (Object.keys(duplicateErrors).length) return res.status(409).json({ error: "An account with these details already exists.", errors: duplicateErrors });

  try {
    const hash = bcrypt.hashSync(body.password, 10);
    const userId = db.transaction(() => {
      const info = db
        .prepare(
          `INSERT INTO users (iin, phone, email, password_hash, full_name, first_name, last_name, middle_name, role, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'applicant', datetime('now'))`
        )
        .run(iin, phone, email, hash, [first, middle, last].filter(Boolean).join(" "), first, last, middle);
      workflow.getApplicationForUser(info.lastInsertRowid);
      db.notify(info.lastInsertRowid, "Welcome to SDU Smart Enrollment! Your account is created. Next step: upload your required documents.", {
        type: "success",
        title: "Account created",
        link: "/dashboard.html#/documents",
        category: "account",
      });
      return info.lastInsertRowid;
    })();
    const user = db.prepare("SELECT * FROM users WHERE id = ?").get(userId);
    res.status(201).json({ token: startSession(user, req), user: publicUser(user) });
  } catch (error) {
    if (String(error.code).startsWith("SQLITE_CONSTRAINT")) {
      return res.status(409).json({ error: "An account with these details already exists." });
    }
    console.error(error);
    res.status(500).json({ error: "Unable to create the account right now." });
  }
});

// US2: after MAX_FAILED_LOGINS wrong passwords in a row the account is locked for LOCK_MINUTES.
const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;
function minutesLocked(user) {
  if (!user.locked_until) return 0;
  const ms = Date.parse(user.locked_until.replace(" ", "T") + "Z") - Date.now();
  return ms > 0 ? Math.ceil(ms / 60000) : 0;
}

router.post("/login", loginLimiter, (req, res) => {
  const password = String(req.body?.password ?? "");
  const login = String(req.body?.login ?? req.body?.iin ?? "").trim();
  const errors = {};
  if (!login) errors.login = "Enter your IIN or email";
  else if (/^\d+$/.test(login) && login.length !== 12) errors.login = "IIN must consist of 12 digits";
  else if (!/^\d+$/.test(login) && !v.EMAIL_PATTERN.test(v.normalizeEmail(login))) errors.login = "Enter a 12-digit IIN or a valid email address";
  if (!password) errors.password = "Enter your password";
  if (Object.keys(errors).length) return res.status(400).json({ error: "Please fix the highlighted fields.", errors });

  const user = db.prepare("SELECT * FROM users WHERE iin = ? OR email = ?").get(login, v.normalizeEmail(login));
  const lockedFor = user ? minutesLocked(user) : 0;
  if (lockedFor > 0) {
    return res.status(423).json({ error: `Too many incorrect attempts. The account is locked for ${lockedFor} more minute${lockedFor === 1 ? "" : "s"}. You can also reset your password.`, code: "ACCOUNT_LOCKED", minutes: lockedFor });
  }
  // Compare even when the user does not exist, so response time does not reveal registered accounts.
  const ok = bcrypt.compareSync(password, user ? user.password_hash : DUMMY_HASH);
  if (!user || !ok) {
    if (user) {
      const fails = (user.failed_logins || 0) + 1;
      if (fails >= MAX_FAILED_LOGINS) {
        db.prepare(`UPDATE users SET failed_logins = 0, locked_until = datetime('now', '+${LOCK_MINUTES} minutes') WHERE id = ?`).run(user.id);
        db.audit(req, "account_locked", "user", user.id, { attempts: fails });
        return res.status(423).json({ error: `Too many incorrect attempts. The account is locked for ${LOCK_MINUTES} minutes. You can also reset your password.`, code: "ACCOUNT_LOCKED", minutes: LOCK_MINUTES });
      }
      db.prepare("UPDATE users SET failed_logins = ? WHERE id = ?").run(fails, user.id);
      const left = MAX_FAILED_LOGINS - fails;
      if (left <= 2) return res.status(401).json({ error: `Incorrect IIN/email or password. ${left} attempt${left === 1 ? "" : "s"} left before the account is locked for ${LOCK_MINUTES} minutes.`, attemptsLeft: left });
    }
    return res.status(401).json({ error: "Incorrect IIN/email or password." });
  }
  if (!user.is_active) return res.status(403).json({ error: "This account is deactivated. Please contact the admissions office." });

  db.prepare("UPDATE users SET last_login_at = datetime('now'), failed_logins = 0, locked_until = NULL WHERE id = ?").run(user.id);
  if (user.role === "applicant") workflow.getApplicationForUser(user.id);
  res.json({ token: startSession(user, req), user: publicUser(user) });
});

router.get("/session", requireAuth, (req, res) => {
  const user = db.prepare("SELECT * FROM users WHERE id = ?").get(req.user.id);
  res.set("Cache-Control", "no-store");
  res.json({ user: publicUser(user) });
});

// Signs out this device. A token from before sessions were recorded has no session of its own,
// so for it every token of the account is invalidated, as before.
router.post("/logout", requireAuth, (req, res) => {
  if (req.user.sessionId) db.prepare("UPDATE user_sessions SET revoked_at = datetime('now') WHERE id = ?").run(req.user.sessionId);
  else db.prepare("UPDATE users SET token_version = token_version + 1 WHERE id = ?").run(req.user.id);
  res.json({ ok: true });
});

// ---------- Signed-in devices ----------
function sessionRows(userId) {
  return db
    .prepare(
      `SELECT id, user_agent, ip, created_at, last_seen_at, expires_at FROM user_sessions
       WHERE user_id = ? AND revoked_at IS NULL AND expires_at > datetime('now') ORDER BY last_seen_at DESC, id DESC`
    )
    .all(userId);
}

router.get("/sessions", requireAuth, (req, res) => {
  res.set("Cache-Control", "no-store");
  res.json({
    current_tracked: Boolean(req.user.sessionId),
    sessions: sessionRows(req.user.id).map((row) => {
      const device = describeDevice(row.user_agent);
      return {
        id: row.id,
        device: device.label,
        browser: device.browser,
        os: device.os,
        mobile: device.mobile,
        ip: row.ip,
        signed_in_at: row.created_at,
        last_active_at: row.last_seen_at,
        expires_at: row.expires_at,
        current: row.id === req.user.sessionId,
      };
    }),
  });
});

// Signs out one device. Ending this device's own session works like Log out.
router.delete("/sessions/:id", requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const result = db
    .prepare("UPDATE user_sessions SET revoked_at = datetime('now') WHERE id = ? AND user_id = ? AND revoked_at IS NULL")
    .run(id, req.user.id);
  if (!result.changes) return res.status(404).json({ error: "This session has already ended." });
  db.audit(req, "session_signed_out", "user", req.user.id, JSON.stringify({ session: id }));
  res.json({ ok: true, current: id === req.user.sessionId });
});

// Signs out every other device and keeps this one. Old tokens without a session are invalidated too
// (token_version), so this device gets a fresh token for the same session.
router.post("/sessions/sign-out-others", requireAuth, (req, res) => {
  const user = db.prepare("SELECT * FROM users WHERE id = ?").get(req.user.id);
  const ended = db.transaction(() => {
    const info = db
      .prepare("UPDATE user_sessions SET revoked_at = datetime('now') WHERE user_id = ? AND revoked_at IS NULL AND id IS NOT ?")
      .run(user.id, req.user.sessionId);
    db.prepare("UPDATE users SET token_version = token_version + 1 WHERE id = ?").run(user.id);
    return info.changes;
  })();
  const fresh = db.prepare("SELECT * FROM users WHERE id = ?").get(user.id);
  const token = req.user.sid ? signToken(fresh, req.user.sid) : startSession(fresh, req);
  db.audit(req, "sessions_signed_out_others", "user", user.id, JSON.stringify({ ended }));
  res.json({ ok: true, ended, token });
});

const RESET_MINUTES = 15;
const CODE_ATTEMPTS = 5;
const CODE_ERROR = `This code is wrong or has expired. After ${CODE_ATTEMPTS} wrong tries the code stops working: then ask for a new one.`;

const isExpired = (row) => codes.isExpired(row.expires_at);
const { hashCode, codeMatches } = codes;

function resetEmail(user, code) {
  const name = v.displayName(user) || "applicant";
  const spaced = `${code.slice(0, 3)} ${code.slice(3)}`;
  const text = [
    `Hello, ${name}!`,
    "",
    "Someone (hopefully you) asked to reset the password of your SDU Smart Enrollment account.",
    "Enter this code on the Forgot password page to choose a new password:",
    "",
    `    ${code}`,
    "",
    `The code works once and expires in ${RESET_MINUTES} minutes. Never share it with anyone, SDU staff included.`,
    "If you did not ask for this, ignore this email: your password stays the same.",
    "",
    "SDU Smart Enrollment",
  ].join("\n");
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const html = `<!doctype html><html><body style="margin:0;background:#f1f2f8;font-family:Arial,Helvetica,sans-serif;color:#151842">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:12px;overflow:hidden">
<tr><td style="background:#151842;color:#ffffff;padding:20px 28px;font-size:18px;font-weight:bold">SDU Smart Enrollment</td></tr>
<tr><td style="padding:28px">
<p style="margin:0 0 14px;font-size:16px">Hello, ${esc(name)}!</p>
<p style="margin:0 0 14px;font-size:15px;line-height:1.5">Someone (hopefully you) asked to reset the password of your SDU Smart Enrollment account. Enter this code on the <b>Forgot password</b> page:</p>
<p style="margin:24px 0;text-align:center"><span style="display:inline-block;background:#fff4e8;border:1px solid #f6c48f;color:#151842;font-size:32px;font-weight:bold;letter-spacing:8px;padding:14px 24px;border-radius:10px;font-family:'Courier New',monospace">${esc(spaced)}</span></p>
<p style="margin:0 0 14px;font-size:13px;line-height:1.5;color:#5b6077">The code works once and expires in ${RESET_MINUTES} minutes. Never share it with anyone, SDU staff included.</p>
<p style="margin:0;font-size:13px;line-height:1.5;color:#5b6077">If you did not ask for this, ignore this email: your password stays the same.</p>
</td></tr></table></td></tr></table></body></html>`;
  return { subject: `${code} is your SDU Smart Enrollment password reset code`, text, html };
}

// Emails a 6-digit one-time code to the address the account was registered with. The answer is the same
// whether or not the account exists, and the email is sent after the response, so neither the text
// nor the response time tells a stranger which accounts are registered.
router.post("/forgot", forgotLimiter, (req, res) => {
  const login = String(req.body?.login ?? req.body?.email ?? "").trim().slice(0, 254);
  if (!login) return res.status(400).json({ error: "Enter your IIN or email.", errors: { login: "Enter your IIN or email" } });
  const user = db.prepare("SELECT * FROM users WHERE iin = ? OR email = ?").get(login, v.normalizeEmail(login));

  if (!mailer.isConfigured()) {
    db.prepare("INSERT INTO password_resets (user_id, requested_login, status) VALUES (?, ?, 'requested')").run(user ? user.id : null, login);
    console.warn("[mail] Password reset requested, but SMTP is not configured (SMTP_HOST / MAIL_FROM in backend/.env), so no email was sent.");
    return res.json({
      ok: true,
      email_delivery: false,
      message:
        "Your request has been recorded, but email sending is not configured on this server, so no email can be sent. " +
        "Please contact the SDU admissions office: after checking your identity they can give you a one-time reset link.",
    });
  }

  const answer = {
    ok: true,
    email_delivery: true,
    minutes: RESET_MINUTES,
    message: `If an account with these details exists, we have sent a 6-digit code to the email it was registered with. The code works for ${RESET_MINUTES} minutes. Check the Spam folder too.`,
  };
  if (!user || !user.is_active || !user.email) {
    db.prepare("INSERT INTO password_resets (user_id, requested_login, status) VALUES (?, ?, 'requested')").run(user ? user.id : null, login);
    return res.json(answer);
  }
  // At most one email per account per minute, even from different networks.
  const recent = db
    .prepare("SELECT id FROM password_resets WHERE user_id = ? AND status = 'issued' AND created_by IS NULL AND created_at > datetime('now', '-60 seconds')")
    .get(user.id);
  if (recent) return res.json(answer);

  const code = codes.newCode();
  const resetId = db.transaction(() => {
    db.prepare("UPDATE password_resets SET status = 'superseded' WHERE user_id = ? AND status IN ('requested','issued','failed','locked')").run(user.id);
    return db
      .prepare(`INSERT INTO password_resets (user_id, requested_login, token_hash, status, expires_at) VALUES (?, ?, ?, 'issued', datetime('now', '+${RESET_MINUTES} minutes'))`)
      .run(user.id, login, hashCode(code)).lastInsertRowid;
  })();
  res.json(answer);

  mailer
    .sendMail({ to: user.email, ...resetEmail(user, code) })
    .then(() => db.audit({ user: { id: user.id, role: "self" }, ip: req.ip }, "password_reset_email_sent", "user", user.id))
    .catch((error) => {
      db.prepare("UPDATE password_resets SET status = 'failed' WHERE id = ?").run(resetId);
      db.audit({ user: { id: user.id, role: "self" }, ip: req.ip }, "password_reset_email_failed", "user", user.id);
      console.error(`[mail] Could not send the password reset email: ${error.message}`);
    });
});

// Finds the active emailed code for this IIN/email and checks it. Every wrong try counts; after
// CODE_ATTEMPTS wrong tries the code is locked. Unknown accounts get the same error as a wrong code.
function checkCode(login, code) {
  login = String(login || "").trim().slice(0, 254);
  code = String(code || "").replace(/\s+/g, "");
  if (!login || !/^\d{6}$/.test(code)) return { error: !login ? "Enter your IIN or email." : "Enter the 6-digit code from the email." };
  const user = db.prepare("SELECT id FROM users WHERE iin = ? OR email = ?").get(login, v.normalizeEmail(login));
  const row = user
    ? db
        .prepare("SELECT * FROM password_resets WHERE user_id = ? AND status = 'issued' AND created_by IS NULL AND token_hash LIKE 'code$%' ORDER BY id DESC LIMIT 1")
        .get(user.id)
    : null;
  if (!row || isExpired(row) || row.attempts >= CODE_ATTEMPTS) return { error: CODE_ERROR };
  if (!codeMatches(row.token_hash, code)) {
    db.prepare(`UPDATE password_resets SET attempts = attempts + 1, status = CASE WHEN attempts + 1 >= ${CODE_ATTEMPTS} THEN 'locked' ELSE status END WHERE id = ?`).run(row.id);
    return { error: CODE_ERROR };
  }
  return { row };
}

// Step 2 of the page: checks the code before the new password is asked for. Does not use it up.
router.post("/reset/verify", resetLimiter, (req, res) => {
  const { error } = checkCode(req.body?.login, req.body?.code);
  if (error) return res.status(400).json({ error, errors: { code: error } });
  res.json({ ok: true });
});

// Step 3: sets the new password with the emailed code (login + code), or with a one-time link token
// an admin created for the applicant.
router.post("/reset", resetLimiter, (req, res) => {
  const { token, code, login, password, confirm_password } = req.body || {};
  const errors = {};
  const pwError = v.passwordError(password);
  if (pwError) errors.password = pwError;
  if (confirm_password !== password) errors.confirm_password = "Passwords do not match";

  let row;
  if (code !== undefined) {
    if (Object.keys(errors).length) return res.status(400).json({ error: "Please fix the highlighted fields.", errors });
    const checked = checkCode(login, code);
    if (checked.error) return res.status(400).json({ error: checked.error, code_invalid: true });
    row = checked.row;
  } else {
    if (!token || typeof token !== "string") return res.status(400).json({ error: "The reset link is invalid." });
    if (Object.keys(errors).length) return res.status(400).json({ error: "Please fix the highlighted fields.", errors });
    const hash = crypto.createHash("sha256").update(token).digest("hex");
    row = db.prepare("SELECT * FROM password_resets WHERE token_hash = ? AND status = 'issued'").get(hash);
    if (!row || isExpired(row)) {
      return res.status(400).json({ error: "This reset link is invalid, already used or expired. Request a new one on the Forgot password page." });
    }
  }
  db.transaction(() => {
    db.prepare("UPDATE users SET password_hash = ?, token_version = token_version + 1, failed_logins = 0, locked_until = NULL, updated_at = datetime('now') WHERE id = ?").run(bcrypt.hashSync(password, 10), row.user_id);
    db.prepare("UPDATE password_resets SET status = 'used', used_at = datetime('now') WHERE id = ?").run(row.id);
    db.prepare("UPDATE user_sessions SET revoked_at = datetime('now') WHERE user_id = ? AND revoked_at IS NULL").run(row.user_id);
  })();
  db.audit({ user: { id: row.user_id, role: "self" }, ip: req.ip }, "password_reset_completed", "user", row.user_id);
  res.json({ ok: true });
});

module.exports = router;
module.exports.publicUser = publicUser;
module.exports.limiters = { checkLimiter, loginLimiter, registerLimiter, forgotLimiter, resetLimiter };
