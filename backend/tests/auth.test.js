const test = require("node:test");
const assert = require("node:assert/strict");
const { setupEnv, startServer, applicantData, registerApplicant, staffToken, makeIin } = require("./helpers");

setupEnv();
const jwt = require("jsonwebtoken");
let api;

test.before(async () => {
  api = await startServer();
});
test.after(async () => api.close());

test("1. registration stores first, last and middle name separately", async () => {
  const data = applicantData({ first_name: "  Daniyar ", last_name: "Zhumabekov", middle_name: "Askarovich" });
  const res = await api.post("/api/auth/register", { body: data });
  assert.equal(res.status, 201);
  assert.equal(res.data.user.first_name, "Daniyar");
  assert.equal(res.data.user.last_name, "Zhumabekov");
  assert.equal(res.data.user.middle_name, "Askarovich");
  assert.equal(res.data.user.full_name, "Daniyar Zhumabekov");
  assert.equal(res.data.user.password_hash, undefined, "no password hash in responses");
  const db = require("../db");
  const row = db.prepare("SELECT first_name, last_name, middle_name, email FROM users WHERE iin = ?").get(data.iin);
  assert.deepEqual({ ...row }, { first_name: "Daniyar", last_name: "Zhumabekov", middle_name: "Askarovich", email: data.email });
});

test("registration validates every field on the server", async () => {
  const res = await api.post("/api/auth/register", {
    body: { first_name: "", last_name: "A1", iin: "123456789012", phone: "123", email: "not-an-email", password: "short", confirm_password: "other" },
  });
  assert.equal(res.status, 400);
  for (const key of ["first_name", "last_name", "iin", "phone", "email", "password", "confirm_password"]) assert.ok(res.data.errors[key], `error for ${key}`);
});

test("IIN validation checks date, century digit and check digit", async () => {
  const good = makeIin();
  const wrongCheck = good.slice(0, 11) + String((Number(good[11]) + 1) % 10);
  const badDate = "051315" + good.slice(6);
  for (const iin of [wrongCheck, badDate, "05031570000a"]) {
    const res = await api.post("/api/auth/register", { body: applicantData({ iin }) });
    assert.equal(res.status, 400, iin);
    assert.ok(res.data.errors.iin);
  }
});

test("2. duplicate IIN and email are rejected (email case-insensitively)", async () => {
  const first = await registerApplicant(api);
  const dupIin = await api.post("/api/auth/register", { body: applicantData({ iin: first.data.iin }) });
  assert.equal(dupIin.status, 409);
  assert.ok(dupIin.data.errors.iin);
  const dupEmail = await api.post("/api/auth/register", { body: applicantData({ email: first.data.email.toUpperCase() }) });
  assert.equal(dupEmail.status, 409);
  assert.ok(dupEmail.data.errors.email);
  const check = await api.get(`/api/auth/check?iin=${first.data.iin}&email=${encodeURIComponent(first.data.email)}`);
  assert.deepEqual(check.data, { iinTaken: true, emailTaken: true });
});

test("3. applicant logs in with IIN or email and sees only their own dashboard", async () => {
  const { data } = await registerApplicant(api, { first_name: "Aliya", last_name: "Nurlanova" });
  const byIin = await api.post("/api/auth/login", { body: { login: data.iin, password: data.password } });
  assert.equal(byIin.status, 200);
  const byEmail = await api.post("/api/auth/login", { body: { login: data.email.toUpperCase(), password: data.password } });
  assert.equal(byEmail.status, 200);
  const me = await api.get("/api/me", { token: byIin.data.token });
  assert.equal(me.status, 200);
  assert.equal(me.data.applicant.first_name, "Aliya");
  assert.equal(me.data.applicant.last_name, "Nurlanova");
  assert.equal(me.data.applicant.display_name, "Aliya Nurlanova");
  assert.match(me.data.application.number, /^SDU-\d{4}-\d{5}$/);
  assert.equal(me.data.application.status, "draft");
  const wrong = await api.post("/api/auth/login", { body: { login: data.iin, password: "WrongPass123" } });
  assert.equal(wrong.status, 401);
});

test("expired, forged and missing tokens are rejected", async () => {
  const { user } = await registerApplicant(api);
  const expired = jwt.sign({ id: user.id, role: "applicant", tv: 0, exp: Math.floor(Date.now() / 1000) - 10 }, process.env.JWT_SECRET);
  const r1 = await api.get("/api/me", { token: expired });
  assert.equal(r1.status, 401);
  assert.equal(r1.data.code, "TOKEN_EXPIRED");
  const forged = jwt.sign({ id: user.id, role: "admin", tv: 0 }, "a-different-secret-a-different-secret-1234");
  assert.equal((await api.get("/api/admin/badges", { token: forged })).status, 401);
  assert.equal((await api.get("/api/me")).status, 401);
});

test("a role claim inside the token cannot escalate privileges", async () => {
  const { user } = await registerApplicant(api);
  const tampered = jwt.sign({ id: user.id, role: "admin", tv: 0 }, process.env.JWT_SECRET);
  assert.equal((await api.get("/api/admin/badges", { token: tampered })).status, 403);
});

test("logout revokes existing tokens", async () => {
  const { token } = await registerApplicant(api);
  assert.equal((await api.post("/api/auth/logout", { token })).status, 200);
  const after = await api.get("/api/me", { token });
  assert.equal(after.status, 401);
});

test("deactivated accounts cannot sign in or use old tokens", async () => {
  const { token, data, user } = await registerApplicant(api);
  const admin = await staffToken(api, "admin");
  assert.equal((await api.put(`/api/admin/users/${user.id}`, { token: admin, body: { is_active: false } })).status, 200);
  assert.equal((await api.get("/api/me", { token })).status, 401);
  assert.equal((await api.post("/api/auth/login", { body: { login: data.email, password: data.password } })).status, 403);
});

test("forgot password is honest about email and admin reset links work once", async () => {
  const { data, user } = await registerApplicant(api);
  const forgot = await api.post("/api/auth/forgot", { body: { login: data.email } });
  assert.equal(forgot.status, 200);
  assert.equal(forgot.data.email_delivery, false);
  assert.match(forgot.data.message, /not configured/);
  const unknown = await api.post("/api/auth/forgot", { body: { login: "nobody@example.kz" } });
  assert.equal(unknown.data.message, forgot.data.message, "same answer for unknown accounts");

  const admin = await staffToken(api, "admin");
  const requests = await api.get("/api/admin/password-resets", { token: admin });
  assert.ok(requests.data.some((r) => r.user_id === user.id && r.status === "requested"));
  const link = await api.post(`/api/admin/users/${user.id}/reset-link`, { token: admin });
  const token = new URL(link.data.path, "http://x").searchParams.get("token");
  const reset = await api.post("/api/auth/reset", { body: { token, password: "BrandNew2026", confirm_password: "BrandNew2026" } });
  assert.equal(reset.status, 200);
  assert.equal((await api.post("/api/auth/reset", { body: { token, password: "Again2026x", confirm_password: "Again2026x" } })).status, 400, "single use");
  assert.equal((await api.post("/api/auth/login", { body: { login: data.email, password: "BrandNew2026" } })).status, 200);
});

test("profile update keeps names separate and validates them", async () => {
  const { token } = await registerApplicant(api);
  const bad = await api.put("/api/profile", { token, body: { first_name: "", last_name: "Ok" } });
  assert.equal(bad.status, 400);
  const ok = await api.put("/api/profile", { token, body: { first_name: "Dana", last_name: "Bekova", middle_name: "Serikkyzy" } });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.first_name, "Dana");
  assert.equal(ok.data.middle_name, "Serikkyzy");
  assert.equal(ok.data.full_name, "Dana Bekova");
});
