// Outgoing email over SMTP (nodemailer). Configured only through backend/.env (SMTP_* variables);
// when SMTP_HOST is empty nothing is sent and callers must say so instead of pretending.
const nodemailer = require("nodemailer");

let transport = null;
let transportKey = "";

function settings() {
  const port = Number(process.env.SMTP_PORT) || 587;
  const secureRaw = String(process.env.SMTP_SECURE || "").toLowerCase();
  return {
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
  return Boolean(s.host && s.from);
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

async function sendMail({ to, subject, text, html }) {
  if (!isConfigured()) throw new Error("SMTP is not configured (set SMTP_HOST and MAIL_FROM in backend/.env).");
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
