// Account lockout and idle sessions (US2). The grant-registry check (US1) was removed in round 18.
const test = require("node:test");
const assert = require("node:assert/strict");
const { setupEnv, startServer, applicantData, registerApplicant, staffToken } = require("./helpers");

setupEnv();
let api, db;
test.before(async () => {
  api = await startServer();
  db = require("../db");
});
test.after(async () => api.close());

test("registration does not depend on a grant list (grant records were removed)", async () => {
  const res = await api.post("/api/auth/register", { body: applicantData() });
  assert.equal(res.status, 201);
  assert.equal(db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'grant_registry'").get(), undefined);
  const admin = await staffToken(api, "admin");
  assert.equal((await api.get("/api/admin/grants", { token: admin })).status, 404);
});

test("US2: five wrong passwords lock the account; admin can unlock", async () => {
  const { data, user } = await registerApplicant(api);
  let res;
  for (let i = 0; i < 4; i++) {
    res = await api.post("/api/auth/login", { body: { login: data.email, password: "WrongPass123" } });
    assert.equal(res.status, 401);
  }
  assert.equal(res.data.attemptsLeft, 1);
  res = await api.post("/api/auth/login", { body: { login: data.email, password: "WrongPass123" } });
  assert.equal(res.status, 423);
  // Even the right password is refused while locked.
  res = await api.post("/api/auth/login", { body: { login: data.email, password: data.password } });
  assert.equal(res.status, 423);
  assert.equal(res.data.code, "ACCOUNT_LOCKED");
  const admin = await staffToken(api, "admin");
  assert.equal((await api.post(`/api/admin/users/${user.id}/unlock`, { token: admin })).status, 200);
  res = await api.post("/api/auth/login", { body: { login: data.email, password: data.password } });
  assert.equal(res.status, 200);
});

test("US2: a session unused for 30 minutes ends", async () => {
  const { token } = await registerApplicant(api);
  assert.equal((await api.get("/api/auth/session", { token })).status, 200);
  db.prepare("UPDATE user_sessions SET last_seen_at = datetime('now', '-31 minutes')").run();
  const res = await api.get("/api/auth/session", { token });
  assert.equal(res.status, 401);
  assert.equal(res.data.code, "SESSION_IDLE");
});
