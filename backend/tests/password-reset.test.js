const test = require("node:test");
const assert = require("node:assert/strict");
const { setupEnv, startServer, registerApplicant, startSmtp, decodeQuotedPrintable } = require("./helpers");

setupEnv();

async function waitFor(fn, ms = 5000) {
  const started = Date.now();
  while (Date.now() - started < ms) {
    const value = fn();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("timed out");
}

let api;
let smtp;
test.before(async () => {
  smtp = await startSmtp();
  process.env.SMTP_HOST = "127.0.0.1";
  process.env.SMTP_PORT = String(smtp.port);
  process.env.SMTP_SECURE = "false";
  process.env.SMTP_USER = "";
  process.env.MAIL_FROM = "SDU Smart Enrollment <noreply@sdu.test>";
  process.env.APP_URL = "https://enroll.example.kz";
  api = await startServer();
});
test.after(async () => {
  await api.close();
  smtp.server.close();
});

// Only the reset emails (a new account also gets an "Account created" notification email).
const resets = () => smtp.messages.filter((m) => /password reset code/.test(decodeQuotedPrintable(m.data)));
const codeOf = (mail) => decodeQuotedPrintable(mail.data).match(/Enter this code on the Forgot password page to choose a new password:\s+(\d{6})/)[1];

test("forgot password emails a 6-digit code to the registered address, and the code changes the password", async () => {
  const { data, user } = await registerApplicant(api);
  const forgot = await api.post("/api/auth/forgot", { body: { login: data.iin } });
  assert.equal(forgot.status, 200);
  assert.equal(forgot.data.email_delivery, true);
  assert.equal(forgot.data.code, undefined, "the code is never in the response");

  const mail = await waitFor(() => resets().find((m) => m.to.includes(data.email)));
  const body = decodeQuotedPrintable(mail.data);
  assert.match(body, /is your SDU Smart Enrollment password reset code/);
  assert.doesNotMatch(body, /forgot-password\.html\?token=/, "no link that only works on the server's own computer");
  const code = codeOf(mail);

  const db = require("../db");
  const row = db.prepare("SELECT * FROM password_resets WHERE user_id = ? ORDER BY id DESC").get(user.id);
  assert.equal(row.status, "issued");
  assert.ok(!row.token_hash.includes(code), "only a salted hash is stored");

  const wrong = String((Number(code) + 1) % 1_000_000).padStart(6, "0");
  const bad = await api.post("/api/auth/reset/verify", { body: { login: data.iin, code: wrong } });
  assert.equal(bad.status, 400);
  assert.match(bad.data.error, /wrong or has expired/);
  assert.equal((await api.post("/api/auth/reset/verify", { body: { login: data.email, code: `${code.slice(0, 3)} ${code.slice(3)}` } })).status, 200, "email works as login, spaces are ignored");

  const weak = await api.post("/api/auth/reset", { body: { login: data.iin, code, password: "short", confirm_password: "short" } });
  assert.equal(weak.status, 400);
  assert.ok(weak.data.errors.password);
  const reset = await api.post("/api/auth/reset", { body: { login: data.iin, code, password: "FreshStart2026", confirm_password: "FreshStart2026" } });
  assert.equal(reset.status, 200);
  assert.equal((await api.post("/api/auth/login", { body: { login: data.email, password: data.password } })).status, 401, "old password stops working");
  assert.equal((await api.post("/api/auth/login", { body: { login: data.email, password: "FreshStart2026" } })).status, 200);
  const again = await api.post("/api/auth/reset", { body: { login: data.iin, code, password: "Again2026x", confirm_password: "Again2026x" } });
  assert.equal(again.status, 400, "the code works once");
  assert.equal(again.data.code_invalid, true);
});

test("five wrong codes lock the code, even the right one stops working", async () => {
  const { data } = await registerApplicant(api);
  await api.post("/api/auth/forgot", { body: { login: data.email } });
  const code = codeOf(await waitFor(() => resets().find((m) => m.to.includes(data.email))));
  const wrong = String((Number(code) + 7) % 1_000_000).padStart(6, "0");
  for (let i = 0; i < 5; i++) assert.equal((await api.post("/api/auth/reset/verify", { body: { login: data.email, code: wrong } })).status, 400);
  assert.equal((await api.post("/api/auth/reset/verify", { body: { login: data.email, code } })).status, 400);
  const db = require("../db");
  assert.equal(db.prepare("SELECT status FROM password_resets WHERE requested_login = ? ORDER BY id DESC").get(data.email).status, "locked");
  // An unknown account gets the same error as a wrong code.
  const unknown = await api.post("/api/auth/reset/verify", { body: { login: "nobody-here@example.kz", code } });
  assert.equal(unknown.status, 400);
  assert.match(unknown.data.error, /wrong or has expired/);
});

test("unknown accounts get the same answer and no email; a second request replaces the first code", async () => {
  const before = resets().length;
  const unknown = await api.post("/api/auth/forgot", { body: { login: "nobody-here@example.kz" } });
  const { data } = await registerApplicant(api);
  const known = await api.post("/api/auth/forgot", { body: { login: data.email } });
  assert.equal(unknown.data.message, known.data.message, "no account enumeration");
  await waitFor(() => resets().length === before + 1);
  assert.ok(!smtp.messages.some((m) => m.to.includes("nobody-here@example.kz")));

  // Within a minute a repeated request sends nothing new (no mail flooding).
  await api.post("/api/auth/forgot", { body: { login: data.email } });
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(resets().length, before + 1);

  // After that a new code replaces the old one.
  const db = require("../db");
  db.prepare("UPDATE password_resets SET created_at = datetime('now', '-2 minutes') WHERE requested_login = ?").run(data.email);
  const firstCode = codeOf(resets().at(-1));
  await api.post("/api/auth/forgot", { body: { login: data.email } });
  await waitFor(() => resets().length === before + 2);
  const secondCode = codeOf(resets().at(-1));
  if (firstCode !== secondCode) {
    const old = await api.post("/api/auth/reset", { body: { login: data.email, code: firstCode, password: "Another2026", confirm_password: "Another2026" } });
    assert.equal(old.status, 400, "the replaced code no longer works");
  }

  // Expired codes are refused.
  db.prepare("UPDATE password_resets SET expires_at = datetime('now', '-1 minute') WHERE status = 'issued'").run();
  assert.equal((await api.post("/api/auth/reset", { body: { login: data.email, code: secondCode, password: "Another2026", confirm_password: "Another2026" } })).status, 400);
});
