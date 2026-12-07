// Email copies of in-app notifications. db.notify() stores the notification and, when it has a category,
// calls queue(id). Mail is sent one message at a time after the request has finished, so a slow SMTP server
// never delays a page. Every notification is emailed at most once: email_status moves from "pending" to
// "sent", "skipped" (category turned off, no SMTP, inactive account) or "failed" (retried up to 3 times).
const db = require("../db");
const mailer = require("./mailer");

const CATEGORIES = {
  deadlines: { label: "Deadline reminders", hint: "3 days before, 1 day before and on the day of each deadline" },
  documents: { label: "Documents", hint: "A document was uploaded, approved or needs a new file; all documents are in" },
  application: { label: "Application", hint: "UNT results, program choice, submission, status changes, decision, dormitory" },
  announcements: { label: "Announcements", hint: "Messages from the admissions office to all applicants" },
  account: { label: "Account", hint: "Account created, email address changed" },
};
const MAX_ATTEMPTS = 3;

// Saved inside users.preferences as { email_notifications: { deadlines: true, ... } }; everything is on by default.
function readEmailPrefs(raw) {
  let saved = {};
  try {
    saved = (JSON.parse(raw || "{}") || {}).email_notifications || {};
  } catch {
    saved = {};
  }
  return Object.fromEntries(Object.keys(CATEGORIES).map((key) => [key, saved[key] !== false]));
}

const esc = (t) => String(t ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

function buildMail(note, user) {
  const name = [user.first_name, user.last_name].filter(Boolean).join(" ") || "applicant";
  const base = mailer.appUrl();
  const open = note.link ? base + note.link : `${base}/dashboard.html#/notifications`;
  const settings = `${base}/dashboard.html#/notifications`;
  const title = note.title || "Update from SDU Smart Enrollment";
  const category = CATEGORIES[note.category];
  const text = [
    `Hello, ${name}!`,
    "",
    note.message,
    "",
    `Open SDU Smart Enrollment: ${open}`,
    "",
    `You get this email because "${category.label}" emails are on. Turn them off on the Notifications page: ${settings}`,
    "SDU Smart Enrollment",
  ].join("\n");
  const accent = note.type === "action" ? "#b42318" : note.type === "warning" ? "#c2610c" : note.type === "success" ? "#1f8f55" : "#1d4189";
  const html = `<!doctype html><html><body style="margin:0;background:#f1f2f8;font-family:Arial,Helvetica,sans-serif;color:#151842">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:540px;background:#ffffff;border-radius:12px;overflow:hidden">
<tr><td style="background:#151842;color:#ffffff;padding:20px 28px;font-size:18px;font-weight:bold">SDU Smart Enrollment</td></tr>
<tr><td style="padding:28px">
<p style="margin:0 0 6px;font-size:12px;font-weight:bold;letter-spacing:1px;text-transform:uppercase;color:${accent}">${esc(category.label)}</p>
<p style="margin:0 0 16px;font-size:20px;font-weight:bold;line-height:1.3">${esc(title)}</p>
<p style="margin:0 0 14px;font-size:15px">Hello, ${esc(name)}!</p>
<p style="margin:0 0 22px;font-size:15px;line-height:1.55;border-left:3px solid ${accent};padding-left:12px">${esc(note.message)}</p>
<p style="margin:0 0 26px"><a href="${esc(open)}" style="display:inline-block;background:#151842;color:#ffffff;text-decoration:none;font-weight:bold;font-size:15px;padding:12px 22px;border-radius:999px">Open SDU Smart Enrollment</a></p>
<p style="margin:0;font-size:12px;line-height:1.5;color:#5b6077">You get this email because &ldquo;${esc(category.label)}&rdquo; emails are on. You can turn them off on the <a href="${esc(settings)}" style="color:#5b6077">Notifications page</a>.</p>
</td></tr></table></td></tr></table></body></html>`;
  return { subject: title, text, html };
}

function mark(id, status, sent = false) {
  db.prepare(
    `UPDATE notifications SET email_status = ?, email_attempts = email_attempts + ?, emailed_at = CASE WHEN ? THEN datetime('now') ELSE emailed_at END WHERE id = ?`
  ).run(status, status === "sent" || status === "failed" ? 1 : 0, sent ? 1 : 0, id);
}

async function deliver(id) {
  const note = db.prepare("SELECT * FROM notifications WHERE id = ?").get(id);
  if (!note || !note.category || !CATEGORIES[note.category] || !["pending", "failed"].includes(note.email_status)) return;
  const user = db.prepare("SELECT id, email, first_name, last_name, preferences, is_active FROM users WHERE id = ?").get(note.user_id);
  if (!user || !user.is_active || !user.email) return mark(id, "skipped");
  if (!readEmailPrefs(user.preferences)[note.category]) return mark(id, "skipped");
  if (!mailer.isConfigured()) return mark(id, "skipped");
  try {
    await mailer.sendMail({ to: user.email, ...buildMail(note, user) });
    mark(id, "sent", true);
  } catch (error) {
    mark(id, "failed");
    console.error(`[notify-mail] notification ${id}: ${error.message}`);
  }
}

// One message at a time, in order.
let chain = Promise.resolve();
const pending = new Set();
function queue(id) {
  if (pending.has(id)) return chain;
  pending.add(id);
  chain = chain
    .then(() => new Promise((resolve) => setImmediate(resolve))) // after the current request's transaction
    .then(() => deliver(id))
    .catch((error) => console.error("[notify-mail]", error))
    .finally(() => pending.delete(id));
  return chain;
}

// Resends emails that failed (for example the SMTP server was down), for a day after the notification.
function retryFailed() {
  const rows = db
    .prepare("SELECT id FROM notifications WHERE email_status = 'failed' AND email_attempts < ? AND created_at > datetime('now', '-1 day') ORDER BY id LIMIT 50")
    .all(MAX_ATTEMPTS);
  rows.forEach((r) => queue(r.id));
  return rows.length;
}

// Resolves when every queued email has been handled (used by tests and on shutdown).
const idle = () => chain;

module.exports = { CATEGORIES, readEmailPrefs, queue, retryFailed, idle, buildMail };
