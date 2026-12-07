// 19: a clean installation (no database file yet) starts and has the SDU catalog.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const { setupEnv, startServer } = require("./helpers");

setupEnv();
assert.equal(fs.existsSync(process.env.DB_PATH), false);
let api;
test.before(async () => {
  api = await startServer();
});
test.after(async () => api.close());

test("19. clean install creates the schema, SDU faculties, programs and checklist", async () => {
  const db = require("../db");
  assert.equal(db.prepare("SELECT COUNT(*) c FROM schema_migrations").get().c, 26);
  const info = await api.get("/api/public/info");
  assert.equal(info.status, 200);
  assert.equal(info.data.university.shortName, "SDU");
  assert.equal(info.data.faculties.length, 4);
  const total = info.data.faculties.reduce((n, f) => n + f.programs.length, 0);
  assert.equal(total, 34);
  const codes = info.data.faculties.flatMap((f) => f.programs.map((p) => p.code));
  assert.ok(codes.includes("6B06101") && codes.includes("6B04102") && codes.includes("6B01503") && !codes.includes("6B0150"));
  assert.ok(codes.every((c) => typeof c === "string"), "codes are stored as text");
  assert.equal(db.prepare("SELECT typeof(code) t FROM programs WHERE code = '6B06101'").get().t, "text");
  assert.ok(db.prepare("SELECT COUNT(*) c FROM document_requirements WHERE is_required = 1").get().c >= 4);
  assert.equal(db.prepare("SELECT COUNT(*) c FROM users").get().c, 0, "no accounts are created without the seed script");
  const page = await fetch(`${api.base}/`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /SDU Smart Enrollment/);
  const uploadsPublic = await fetch(`${api.base}/data/uploads/`);
  assert.equal(uploadsPublic.status, 404, "uploads are not served statically");
  const unknownApi = await api.get("/api/nope");
  assert.equal(unknownApi.status, 404);
});

test("seed script is idempotent and non-destructive", async () => {
  const { execFileSync } = require("child_process");
  const path = require("path");
  const env = { ...process.env, SEED_ADMIN_PASSWORD: "AdminPass2026", SEED_OFFICER_PASSWORD: "OfficerPass2026" };
  execFileSync(process.execPath, [path.join(__dirname, "..", "seed.js")], { env, stdio: "pipe" });
  const out = execFileSync(process.execPath, [path.join(__dirname, "..", "seed.js")], { env, stdio: "pipe" }).toString();
  assert.match(out, /No new accounts were needed/);
  const db = require("../db");
  assert.equal(db.prepare("SELECT COUNT(*) c FROM users WHERE role IN ('admin','officer')").get().c, 2);
  const login = await api.post("/api/auth/login", { body: { login: "admin@sdu-enroll.local", password: "AdminPass2026" } });
  assert.equal(login.status, 200);
});
