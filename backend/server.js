// Some home networks hand out IPv6 addresses that do not actually reach the internet; Node would then wait
// on them (curl falls back to IPv4 by itself). Prefer IPv4 for outgoing connections (AI check, email).
require("dns").setDefaultResultOrder(["ipv4first", "ipv6first", "verbatim"].includes(process.env.DNS_ORDER) ? process.env.DNS_ORDER : "ipv4first");
const express = require("express");
const cors = require("cors");
const path = require("path");

// Fail fast on a missing/short JWT_SECRET before touching the database.
require("./middleware/auth");
const db = require("./db");
const workflow = require("./lib/workflow");

const authRoutes = require("./routes/auth");
const profileRoutes = require("./routes/profile");
const applicationRoutes = require("./routes/applications");
const documentRoutes = require("./routes/documents");
const officerRoutes = require("./routes/officer");
const adminRoutes = require("./routes/admin");

function createApp({ logRequests = false } = {}) {
  const app = express();
  app.disable("x-powered-by");
  if (logRequests) app.use(requestLogger);
  if (process.env.TRUST_PROXY) app.set("trust proxy", process.env.TRUST_PROXY);

  // Only the configured origin(s) may call the API from a browser. The frontend is served by
  // this same server, so in the default setup no cross-origin access is needed at all.
  const origins = String(process.env.CORS_ORIGIN || "http://localhost:4000").split(",").map((o) => o.trim()).filter(Boolean);
  app.use(cors({ origin: (origin, cb) => cb(null, !origin || origins.includes(origin)), credentials: false }));

  app.use((req, res, next) => {
    res.set("X-Content-Type-Options", "nosniff");
    res.set("X-Frame-Options", "DENY");
    res.set("Referrer-Policy", "same-origin");
    res.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    if (!req.path.startsWith("/api/documents/")) {
      res.set(
        "Content-Security-Policy",
        "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
      );
    }
    next();
  });
  app.use(express.json({ limit: "100kb" }));

  app.get("/api/health", (req, res) => res.json({ ok: true }));
  app.use("/api/auth", authRoutes);
  app.use("/api/profile", profileRoutes);
  app.use("/api/documents", documentRoutes);
  app.use("/api/officer", officerRoutes);
  app.use("/api/admin", adminRoutes);
  app.use("/api", applicationRoutes);
  app.use("/api", (req, res) => res.status(404).json({ error: "API endpoint not found." }));

  app.use(express.static(path.join(__dirname, "..", "frontend"), { extensions: ["html"] }));

  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error.type === "entity.parse.failed") return res.status(400).json({ error: "The request body is not valid JSON." });
    if (error.type === "entity.too.large") return res.status(413).json({ error: "The request is too large." });
    console.error(error);
    res.status(500).json({ error: "Something went wrong on the server. Please try again." });
  });
  return app;
}

// One terminal line per API call: time, method, path (no query string), status, duration, who called it.
// Turn off with LOG_REQUESTS=0. Request bodies, tokens and file contents are never logged.
function requestLogger(req, res, next) {
  if (!req.path.startsWith("/api/")) return next();
  const started = process.hrtime.bigint();
  res.on("finish", () => {
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    const s = res.statusCode;
    const color = s >= 500 ? 31 : s >= 400 ? 33 : s >= 300 ? 36 : 32;
    const who = req.user ? `user#${req.user.id} ${req.user.role}` : "guest";
    const time = new Date().toLocaleTimeString("en-GB", { hour12: false });
    const status = process.stdout.isTTY ? `\x1b[${color}m${s}\x1b[0m` : String(s);
    console.log(`${time}  ${req.method.padEnd(6)} ${req.originalUrl.split("?")[0].padEnd(34)} ${status}  ${ms.toFixed(1).padStart(6)} ms  ${who}`);
  });
  next();
}

// IPv4 addresses of this computer on the local network (Wi-Fi, Ethernet).
function lanAddresses() {
  const out = [];
  for (const list of Object.values(require("os").networkInterfaces())) {
    for (const addr of list || []) if (addr.family === "IPv4" && !addr.internal) out.push(addr.address);
  }
  return out;
}

function start(port = process.env.PORT || 4000) {
  const app = createApp({ logRequests: process.env.LOG_REQUESTS !== "0" });
  // HOST empty = all network interfaces, so phones and laptops on the same Wi-Fi can open the site.
  // HOST=127.0.0.1 keeps it on this computer only.
  const host = process.env.HOST || undefined;
  const server = app.listen(port, host, () => {
    const p = server.address().port;
    console.log(`SDU Smart Enrollment running on http://localhost:${p}`);
    if (!host || !/^(127\.|localhost$|::1$)/.test(host)) {
      const lan = lanAddresses();
      if (lan.length) console.log(`Other devices on the same Wi-Fi: ${lan.map((ip) => `http://${ip}:${p}`).join("  ")}`);
    }
    const n = (t) => db.prepare(`SELECT COUNT(*) c FROM ${t}`).get().c;
    const mailer = require("./lib/mailer");
    const ms = mailer.settings();
    console.log(mailer.isConfigured() ? `Email: SMTP ${ms.host}:${ms.port} as ${ms.from}, links point to ${mailer.appUrl()}` : "Email: not configured (SMTP_HOST / MAIL_FROM empty), password reset emails are not sent");
    console.log(`SQLite database: ${db.DB_PATH} (users ${n("users")}, applications ${n("applications")}, documents ${n("documents")}, deadlines ${n("deadlines")})`);
    const ollama = require("./lib/ollama");
    if (process.env.AI_DOC_CHECK === "off") console.log("AI document check: off (AI_DOC_CHECK=off)");
    else
      ollama.status({ fresh: true }).then((st) =>
        console.log(st.ready ? `AI document check + UNT reading: Ollama ${ollama.model()} at ${ollama.baseUrl()}` : `AI document check: waiting for Ollama. ${st.reason} Uploads go to the admissions office until it runs.`)
      );
  });
  // Deadline reminders for every applicant, hourly (plus on every dashboard load).
  const timer = setInterval(() => {
    try {
      workflow.runAllReminders();
      require("./lib/notify-mail").retryFailed();
    } catch (error) {
      console.error("[reminders]", error);
    }
  }, 60 * 60 * 1000);
  timer.unref();
  server.on("close", () => clearInterval(timer));
  return server;
}

if (require.main === module) start();

module.exports = { createApp, start, db };
