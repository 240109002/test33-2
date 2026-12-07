// Test harness: every test file runs in its own process with its own temporary database and
// upload folder, so the real backend/data/university.db is never touched.
const fs = require("fs");
const os = require("os");
const path = require("path");
const zlib = require("zlib");

function setupEnv({ dbFile } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sdu-test-"));
  process.env.DB_PATH = dbFile || path.join(dir, "test.db");
  process.env.UPLOAD_DIR = path.join(dir, "uploads");
  process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret-test-secret-test-secret-123456";
  process.env.RATE_LIMIT_OFF = "1";
  // Tests never use the developer's real SMTP account or Anthropic key from backend/.env.
  process.env.SMTP_HOST = "";
  process.env.MAIL_FROM = "";
  process.env.ANTHROPIC_API_KEY = "";
  // Tests never talk to a real Ollama on the developer's computer: the AI document check is off and the address
  // points at a closed port. tests/doc-ai.test.js starts its own stand-in Ollama and switches the check on.
  process.env.AI_DOC_CHECK = "off";
  process.env.OLLAMA_URL = "http://127.0.0.1:9";
  process.env.QUIET_MIGRATIONS = "1";
  process.env.SKIP_MIGRATION_BACKUP = process.env.SKIP_MIGRATION_BACKUP || "1";
  return dir;
}

async function startServer() {
  const { createApp } = require("../server");
  const app = createApp();
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const request = async (method, url, { token, body, form, headers: extra } = {}) => {
    const headers = { ...(extra || {}) };
    if (token) headers.Authorization = `Bearer ${token}`;
    let payload;
    if (form) payload = form;
    else if (body !== undefined && method !== "GET") {
      headers["Content-Type"] = "application/json";
      payload = JSON.stringify(body);
    }
    const res = await fetch(base + url, { method, headers, body: payload });
    const type = res.headers.get("content-type") || "";
    const data = type.includes("application/json") ? await res.json() : Buffer.from(await res.arrayBuffer());
    return { status: res.status, data, headers: res.headers };
  };
  return {
    base,
    close: () => new Promise((r) => server.close(r)),
    get: (url, opts) => request("GET", url, opts),
    post: (url, opts) => request("POST", url, opts),
    put: (url, opts) => request("PUT", url, opts),
    patch: (url, opts) => request("PATCH", url, opts),
    del: (url, opts) => request("DELETE", url, opts),
  };
}

let iinCounter = 0;
function makeIin() {
  const { iinCheckDigit } = require("../lib/validators");
  for (;;) {
    iinCounter += 1;
    const candidate = `050315${5}${String(iinCounter).padStart(4, "0")}`;
    const check = iinCheckDigit(candidate);
    if (check !== null) return candidate + check;
  }
}

let seq = 0;
function applicantData(overrides = {}) {
  seq += 1;
  return {
    first_name: "Aruzhan",
    last_name: "Serikova",
    middle_name: "",
    iin: makeIin(),
    phone: `+7 701 555 ${String(10 + (seq % 89)).padStart(2, "0")} ${String(10 + seq).slice(-2)}`,
    email: `applicant${seq}-${Date.now()}@example.kz`,
    password: "Applicant2026",
    confirm_password: "Applicant2026",
    ...overrides,
  };
}

async function registerApplicant(api, overrides) {
  const data = applicantData(overrides);
  const res = await api.post("/api/auth/register", { body: data });
  if (res.status !== 201) throw new Error(`register failed: ${res.status} ${JSON.stringify(res.data)}`);
  return { token: res.data.token, user: res.data.user, data };
}

// Staff accounts are created directly in the database (as the seed script does).
async function staffToken(api, role) {
  const bcrypt = require("bcryptjs");
  const db = require("../db");
  const email = `${role}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@sdu.test`;
  db.prepare("INSERT INTO users (iin, phone, email, password_hash, first_name, last_name, full_name, role) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(
    makeIin(),
    "+7 701 000 00 00",
    email,
    bcrypt.hashSync("StaffPass2026", 4),
    role === "admin" ? "Admin" : "Officer",
    "Tester",
    `${role} Tester`,
    role
  );
  const res = await api.post("/api/auth/login", { body: { login: email, password: "StaffPass2026" } });
  if (res.status !== 200) throw new Error(`staff login failed ${JSON.stringify(res.data)}`);
  return res.data.token;
}

// ---- Minimal valid files ----
// Every call returns a different file, so the duplicate-file check does not reject test uploads.
function pdfBuffer(extraBytes = 600) {
  const unique = require("crypto").randomBytes(8).toString("hex");
  return Buffer.from(`%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n%${unique}${"x".repeat(extraBytes)}\ntrailer << /Root 1 0 R >>\n%%EOF\n`, "latin1");
}
// A 480x480 picture (big enough for the "too small to read" check); the first row is random.
function pngBuffer(w = 480, h = 480) {
  const crc32 = (buf) => {
    let c;
    const table = [];
    for (let n = 0; n < 256; n++) {
      c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
    let crc = 0xffffffff;
    for (const b of buf) crc = table[(crc ^ b) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  require("crypto").randomBytes(w * 3).copy(raw, 1);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

function fileForm(fields, buffer, filename, type = "application/pdf") {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, String(v));
  if (buffer) form.append("file", new Blob([buffer], { type }), filename);
  return form;
}

const net = require("net");
// A tiny SMTP server on 127.0.0.1 that stores every message it receives (no TLS, no auth).
function startSmtp() {
  const messages = [];
  const server = net.createServer((socket) => {
    let buffer = "";
    let inData = false;
    let current = { to: [], data: "" };
    socket.write("220 test-smtp ready\r\n");
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      for (;;) {
        if (inData) {
          const end = buffer.indexOf("\r\n.\r\n");
          if (end === -1) return;
          current.data = buffer.slice(0, end);
          buffer = buffer.slice(end + 5);
          inData = false;
          messages.push(current);
          current = { to: [], data: "" };
          socket.write("250 OK queued\r\n");
          continue;
        }
        const nl = buffer.indexOf("\r\n");
        if (nl === -1) return;
        const line = buffer.slice(0, nl);
        buffer = buffer.slice(nl + 2);
        const cmd = line.slice(0, 4).toUpperCase();
        if (cmd === "EHLO" || cmd === "HELO") socket.write("250-test-smtp\r\n250 8BITMIME\r\n");
        else if (cmd === "MAIL") socket.write("250 OK\r\n");
        else if (cmd === "RCPT") {
          current.to.push(line.replace(/^RCPT TO:\s*/i, "").replace(/[<>]/g, ""));
          socket.write("250 OK\r\n");
        } else if (cmd === "DATA") {
          inData = true;
          socket.write("354 go ahead\r\n");
        } else if (cmd === "QUIT") {
          socket.end("221 bye\r\n");
          return;
        } else socket.write("250 OK\r\n");
      }
    });
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port, messages })));
}

function decodeQuotedPrintable(text) {
  return text.replace(/=\r?\n/g, "").replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
}


module.exports = { setupEnv, startServer, makeIin, applicantData, registerApplicant, staffToken, pdfBuffer, pngBuffer, fileForm, startSmtp, decodeQuotedPrintable };
