// Outgoing email. Two ways, configured only through environment variables / backend/.env:
// - MAILJET_API_KEY + MAILJET_SECRET_KEY set: sent over HTTPS through the Mailjet API.
// - BREVO_API_KEY set: sent over HTTPS through the Brevo API (works on hosts that block SMTP ports,
//   such as Render's free plan, which blocks ports 25, 465 and 587).
// - otherwise SMTP (nodemailer, SMTP_* variables).
// When neither is configured nothing is sent and callers must say so instead of pretending.
const nodemailer = require("nodemailer");

let transport = null;
let transportKey = "";

function settings() {
  const port = Number(process.env.SMTP_PORT) || 587;
  const secureRaw = String(process.env.SMTP_SECURE || "").toLowerCase();
  const from = String(process.env.MAIL_FROM || "").trim() || String(process.env.SMTP_USER || "").trim();
  const mjKey = String(process.env.MAILJET_API_KEY || "").trim();
  const mjSecret = String(process.env.MAILJET_SECRET_KEY || "").trim();
  if (mjKey && mjSecret) {
    return { provider: "mailjet", host: "api.mailjet.com (HTTPS API)", port: 443, secure: true, key: mjKey, secret: mjSecret, from };
  }
  const brevoKey = String(process.env.BREVO_API_KEY || "").trim();
  if (brevoKey) {
    return {
      provider: "brevo",
      host: "api.brevo.com (HTTPS API)",
      port: 443,
      secure: true,
      key: brevoKey,
      from: String(process.env.MAIL_FROM || "").trim() || String(process.env.SMTP_USER || "").trim(),
    };
  }
  return {
    provider: "smtp",
    host: String(process.env.SMTP_HOST || "").trim(),
    port,
    secure: secureRaw ? ["1", "true", "yes"].includes(secureRaw) : port === 465,
    user: String(process.env.SMTP_USER || "").trim(),
    pass: String(process.env.SMTP_PASS || ""),
    from: String(process.env.MAIL_FROM || "").trim() || String(process.env.SMTP_USER || "").trim(),
  };
}

function isConfigured() {
  const s = settings();
  return Boolean((s.provider === "smtp" ? s.host : s.key) && s.from);
}

function getTransport() {
  const s = settings();
  const key = JSON.stringify([s.host, s.port, s.secure, s.user, s.pass]);
  if (!transport || key !== transportKey) {
    transport = nodemailer.createTransport({
      host: s.host,
      port: s.port,
      secure: s.secure,
      auth: s.user ? { user: s.user, pass: s.pass } : undefined,
      connectionTimeout: 15_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
      disableFileAccess: true,
      disableUrlAccess: true,
    });
    transportKey = key;
  }
  return transport;
}

// "SDU Smart Enrollment <me@gmail.com>" -> { name, email }
function parseAddress(value) {
  const m = String(value || "").match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  return m ? { name: m[1].trim() || undefined, email: m[2].trim() } : { email: String(value || "").trim() };
}

async function sendViaBrevo(s, { to, subject, text, html }) {
  const body = { sender: parseAddress(s.from), to: [{ email: to }], subject };
  if (html) body.htmlContent = html;
  if (text) body.textContent = text;
  const res = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: { "api-key": s.key, "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Brevo API ${res.status}: ${data.message || data.code || "request failed"}`);
  return { messageId: data.messageId, accepted: [to] };
}

async function sendViaMailjet(s, { to, subject, text, html }) {
  const sender = parseAddress(s.from);
  const message = { From: { Email: sender.email, Name: sender.name }, To: [{ Email: to }], Subject: subject };
  if (text) message.TextPart = text;
  if (html) message.HTMLPart = html;
  const res = await fetch("https://api.mailjet.com/v3.1/send", {
    method: "POST",
    headers: { authorization: "Basic " + Buffer.from(`${s.key}:${s.secret}`).toString("base64"), "content-type": "application/json" },
    body: JSON.stringify({ Messages: [message] }),
    signal: AbortSignal.timeout(20_000),
  });
  const data = await res.json().catch(() => ({}));
  const result = (data.Messages || [])[0] || {};
  if (!res.ok || result.Status !== "success") {
    const why = (result.Errors || []).map((e) => e.ErrorMessage).join("; ") || data.ErrorMessage || "request failed";
    throw new Error(`Mailjet API ${res.status}: ${why}`);
  }
  return { messageId: ((result.To || [])[0] || {}).MessageID, accepted: [to] };
}

async function sendMail({ to, subject, text, html }) {
  if (!isConfigured()) throw new Error("Email is not configured (set MAILJET_API_KEY + MAILJET_SECRET_KEY, BREVO_API_KEY or SMTP_HOST, and MAIL_FROM).");
  const s = settings();
  if (s.provider === "mailjet") return sendViaMailjet(s, { to, subject, text, html });
  if (s.provider === "brevo") return sendViaBrevo(s, { to, subject, text, html });
  const info = await getTransport().sendMail({ from: settings().from, to, subject, text, html });
  return { messageId: info.messageId, accepted: info.accepted };
}

// Public address used in links inside emails. Never taken from the request's Host header,
// so a forged header cannot redirect reset links to another site.
function appUrl() {
  const url = String(process.env.APP_URL || "").trim().replace(/\/+$/, "");
  return url || `http://localhost:${process.env.PORT || 4000}`;
}

function maskEmail(email) {
  const [name, domain] = String(email || "").split("@");
  if (!domain) return "";
  return `${name.slice(0, 2)}${"•".repeat(Math.max(1, name.length - 2))}@${domain}`;
}

module.exports = { isConfigured, sendMail, appUrl, maskEmail, settings };
