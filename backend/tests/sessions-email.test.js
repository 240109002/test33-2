const test = require("node:test");
const assert = require("node:assert/strict");
const { setupEnv, startServer, registerApplicant, startSmtp, decodeQuotedPrintable } = require("./helpers");

setupEnv();

const MAC_CHROME = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36";
const IPHONE_SAFARI = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1";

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
  api = await startServer();
});
test.after(async () => {
  await api.close();
  smtp.server.close();
});

const login = (data, ua) => api.post("/api/auth/login", { body: { login: data.email, password: data.password }, headers: { "User-Agent": ua } });

test("each sign-in is a session the user can see and end; signing out others keeps this device", async () => {
  const { data } = await registerApplicant(api);
  const mac = (await login(data, MAC_CHROME)).data.token;
  const phone = (await login(data, IPHONE_SAFARI)).data.token;

  const list = await api.get("/api/auth/sessions", { token: mac });
  assert.equal(list.status, 200);
  assert.equal(list.data.sessions.length, 3, "registration + two logins");
  const me = list.data.sessions.find((s) => s.current);
  assert.equal(me.device, "Chrome on macOS");
  const iphone = list.data.sessions.find((s) => s.device === "Safari on iPhone");
  assert.ok(iphone && iphone.mobile && !iphone.current);
  assert.ok(!("sid" in me) && !("user_agent" in me), "no secrets or raw data in the list");

  // End the phone's session from the Mac: the phone is signed out at once, the Mac is not.
  assert.equal((await api.del(`/api/auth/sessions/${iphone.id}`, { token: mac })).status, 200);
  assert.equal((await api.get("/api/profile", { token: phone })).status, 401);
  assert.equal((await api.get("/api/profile", { token: mac })).status, 200);
  assert.equal((await api.del(`/api/auth/sessions/${iphone.id}`, { token: mac })).status, 404, "already ended");

  // Another user's session cannot be ended.
  const other = await registerApplicant(api);
  const otherId = (await api.get("/api/auth/sessions", { token: other.token })).data.sessions[0].id;
  assert.equal((await api.del(`/api/auth/sessions/${otherId}`, { token: mac })).status, 404);
  assert.equal((await api.get("/api/profile", { token: other.token })).status, 200);

  // Sign out everywhere else: only this device stays, with a fresh token for the same session.
  const tablet = (await login(data, IPHONE_SAFARI)).data.token;
  const out = await api.post("/api/auth/sessions/sign-out-others", { token: mac });
  assert.equal(out.status, 200);
  assert.ok(out.data.ended >= 2);
  assert.equal((await api.get("/api/profile", { token: tablet })).status, 401);
  assert.equal((await api.get("/api/profile", { token: mac })).status, 401, "the old token of this device is replaced");
  const after = await api.get("/api/auth/sessions", { token: out.data.token });
  assert.equal(after.status, 200);
  assert.deepEqual(after.data.sessions.map((s) => s.current), [true]);

  // Log out ends only this session.
  const second = (await login(data, IPHONE_SAFARI)).data.token;
  assert.equal((await api.post("/api/auth/logout", { token: second })).status, 200);
  assert.equal((await api.get("/api/profile", { token: second })).status, 401);
  assert.equal((await api.get("/api/profile", { token: out.data.token })).status, 200, "other devices stay signed in");
});

test("changing the password ends the other sessions", async () => {
  const { data } = await registerApplicant(api);
  const a = (await login(data, MAC_CHROME)).data.token;
  const b = (await login(data, IPHONE_SAFARI)).data.token;
  const changed = await api.put("/api/profile/password", { token: a, body: { current_password: data.password, new_password: "Changed2026x", confirm_password: "Changed2026x" } });
  assert.equal(changed.status, 200);
  assert.equal((await api.get("/api/profile", { token: b })).status, 401);
  const list = await api.get("/api/auth/sessions", { token: changed.data.token });
  assert.deepEqual(list.data.sessions.map((s) => s.current), [true]);
});

const codeOf = (mail) => decodeQuotedPrintable(mail.data).match(/Enter this code on your Profile page to confirm it:\s+(\d{6})/)[1];

test("email changes only after the code sent to the new address; the old address is told", async () => {
  const { data, token } = await registerApplicant(api);
  const newEmail = `new.${Date.now()}@example.kz`;

  // The profile form can no longer change the email directly.
  const direct = await api.put("/api/profile", { token, body: { first_name: data.first_name, last_name: data.last_name, email: newEmail } });
  assert.equal(direct.status, 400);
  assert.ok(direct.data.errors.email);

  const wrongPw = await api.post("/api/profile/email", { token, body: { new_email: newEmail, password: "nope-nope-1" } });
  assert.equal(wrongPw.status, 400);
  assert.ok(wrongPw.data.errors.password);
  const taken = await registerApplicant(api);
  assert.equal((await api.post("/api/profile/email", { token, body: { new_email: taken.data.email, password: data.password } })).data.errors.new_email, "This email is already registered");

  const req = await api.post("/api/profile/email", { token, body: { new_email: newEmail, password: data.password } });
  assert.equal(req.status, 200);
  assert.equal(req.data.pending_email.email, newEmail);
  const mail = await waitFor(() => smtp.messages.find((m) => m.to.includes(newEmail)));
  const code = codeOf(mail);
  assert.equal((await api.get("/api/profile", { token })).data.email, data.email, "nothing changes before the code");
  assert.equal((await api.get("/api/profile", { token })).data.pending_email.email, newEmail);
  assert.equal((await api.post("/api/profile/email", { token, body: { new_email: newEmail, password: data.password } })).status, 429, "one code a minute");

  const wrong = String((Number(code) + 1) % 1_000_000).padStart(6, "0");
  assert.equal((await api.post("/api/profile/email/confirm", { token, body: { code: wrong } })).status, 400);
  const ok = await api.post("/api/profile/email/confirm", { token, body: { code: `${code.slice(0, 3)} ${code.slice(3)}` } });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.email, newEmail);
  assert.equal(ok.data.pending_email, null);
  assert.equal((await api.post("/api/profile/email/confirm", { token, body: { code } })).status, 400, "the code works once");

  const notice = await waitFor(() => smtp.messages.find((m) => m.to.includes(data.email) && /was changed/.test(decodeQuotedPrintable(m.data))));
  assert.doesNotMatch(decodeQuotedPrintable(notice.data), new RegExp(newEmail.replace(/[.]/g, "\\.")), "the old address sees only a masked new address");
  assert.equal((await api.post("/api/auth/login", { body: { login: newEmail, password: data.password } })).status, 200, "log in with the new email");
  assert.equal((await api.post("/api/auth/login", { body: { login: data.email, password: data.password } })).status, 401);
  const notes = await api.get("/api/notifications", { token });
  assert.ok(JSON.stringify(notes.data).includes("Email changed"));
});

test("five wrong codes lock the email change; cancel removes it; without SMTP it is refused honestly", async () => {
  const { data, token } = await registerApplicant(api);
  const newEmail = `lock.${Date.now()}@example.kz`;
  await api.post("/api/profile/email", { token, body: { new_email: newEmail, password: data.password } });
  const code = codeOf(await waitFor(() => smtp.messages.find((m) => m.to.includes(newEmail))));
  const wrong = String((Number(code) + 3) % 1_000_000).padStart(6, "0");
  for (let i = 0; i < 5; i++) await api.post("/api/profile/email/confirm", { token, body: { code: wrong } });
  assert.equal((await api.post("/api/profile/email/confirm", { token, body: { code } })).status, 400, "locked");
  assert.equal((await api.get("/api/profile", { token })).data.email, data.email);

  const db = require("../db");
  db.prepare("UPDATE email_changes SET created_at = datetime('now', '-2 minutes') WHERE user_id = (SELECT id FROM users WHERE email = ?)").run(data.email);
  await api.post("/api/profile/email", { token, body: { new_email: `x${newEmail}`, password: data.password } });
  assert.ok((await api.get("/api/profile", { token })).data.pending_email);
  assert.equal((await api.del("/api/profile/email", { token })).status, 200);
  assert.equal((await api.get("/api/profile", { token })).data.pending_email, null);

  const host = process.env.SMTP_HOST;
  process.env.SMTP_HOST = "";
  const off = await api.post("/api/profile/email", { token, body: { new_email: `off.${Date.now()}@example.kz`, password: data.password } });
  process.env.SMTP_HOST = host;
  assert.equal(off.status, 503);
  assert.match(off.data.error, /not set up/);
});
