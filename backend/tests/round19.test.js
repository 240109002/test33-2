// Round 19: faculty pictures and the Password resets badge.
const test = require("node:test");
const assert = require("node:assert/strict");
const { setupEnv, startServer, registerApplicant, staffToken, pngBuffer, pdfBuffer, fileForm } = require("./helpers");

setupEnv();
let api;
test.before(async () => {
  api = await startServer();
});
test.after(async () => api.close());

test("SDU faculties keep their emblems; an uploaded picture replaces it and is served publicly", async () => {
  const admin = await staffToken(api, "admin");
  const list = (await api.get("/api/admin/faculties", { token: admin })).data;
  const bs = list.find((f) => f.code === "BS");
  assert.equal(bs.image, "img/faculty-bs.png");
  const created = await api.post("/api/admin/faculties", { token: admin, body: { code: "PICT", name: "Picture Faculty" } });
  assert.equal(created.status, 201);
  const id = created.data.id;
  const bad = await api.put(`/api/admin/faculties/${id}/image`, { token: admin, form: fileForm({}, pdfBuffer(), "x.pdf", "application/pdf") });
  assert.equal(bad.status, 400);
  const up = await api.put(`/api/admin/faculties/${id}/image`, { token: admin, form: fileForm({}, pngBuffer(64, 64), "logo.png", "image/png") });
  assert.equal(up.status, 200);
  assert.match(up.data.image, /^api\/faculty-images\/\d+-[0-9a-f-]+\.png$/);
  const res = await fetch(`${api.base}/${up.data.image}`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "image/png");
  const { token } = await registerApplicant(api);
  const faculties = (await api.get("/api/faculties", { token })).data;
  assert.equal(faculties.find((f) => f.id === id).image, up.data.image);
  assert.equal((await api.del(`/api/admin/faculties/${id}/image`, { token: admin })).status, 200);
  assert.equal((await fetch(`${api.base}/${up.data.image}`)).status, 404);
  assert.equal((await api.del(`/api/admin/faculties/${id}`, { token: admin })).status, 200);
});

test("Password resets badge counts accounts waiting for the admin and drops when a request is closed", async () => {
  const admin = await staffToken(api, "admin");
  const count = async () => (await api.get("/api/admin/badges", { token: admin })).data.passwordResetRequests;
  const before = await count();
  await api.post("/api/auth/forgot", { body: { login: "nobody-here@example.com" } });
  assert.equal(await count(), before, "a login with no account is not counted");
  const { data } = await registerApplicant(api);
  await api.post("/api/auth/forgot", { body: { login: data.email } });
  await api.post("/api/auth/forgot", { body: { login: data.email } });
  assert.equal(await count(), before + 1, "two requests of one account count once");
  const rows = (await api.get("/api/admin/password-resets", { token: admin })).data;
  const mine = rows.find((r) => r.requested_login === data.email && r.status === "requested");
  assert.equal((await api.post(`/api/admin/password-resets/${mine.id}/dismiss`, { token: admin })).status, 200);
  assert.equal(await count(), before);
});

test("FAQ votes from the assistant reach the admin Helpful column", async () => {
  const admin = await staffToken(api, "admin");
  const faq = (await api.get("/api/admin/faq", { token: admin })).data.find((f) => f.is_published);
  assert.equal((await api.post(`/api/faq/${faq.id}/vote`, { body: { helpful: true } })).status, 200);
  assert.equal((await api.post(`/api/faq/${faq.id}/vote`, { body: { helpful: "yes" } })).status, 400);
  const after = (await api.get("/api/admin/faq", { token: admin })).data.find((f) => f.id === faq.id);
  assert.equal(after.helpful_yes, faq.helpful_yes + 1);
});

test("deadlines: the status follows from the date or period the admin fills in", async () => {
  const admin = await staffToken(api, "admin");
  const mk = async (body) => (await api.post("/api/admin/deadlines", { token: admin, body: { title: "Round 29 check", admission_year: 2027, ...body } })).data.id;
  const db = require("../db");
  const st = (id) => db.prepare("SELECT status FROM deadlines WHERE id = ?").get(id).status;
  assert.equal(st(await mk({ due_date: "2027-07-20" })), "confirmed");
  assert.equal(st(await mk({ estimated_period: "August 2027" })), "estimated");
  assert.equal(st(await mk({})), "tba");
});

test("FAQ vote: changing an earlier vote moves the count instead of adding a second one", async () => {
  const admin = await staffToken(api, "admin");
  const faq = (await api.get("/api/admin/faq", { token: admin })).data.find((f) => f.is_published);
  assert.equal((await api.post(`/api/faq/${faq.id}/vote`, { body: { helpful: true } })).status, 200);
  assert.equal((await api.post(`/api/faq/${faq.id}/vote`, { body: { helpful: false, previous: true } })).status, 200);
  const after = (await api.get("/api/admin/faq", { token: admin })).data.find((f) => f.id === faq.id);
  assert.equal(after.helpful_yes, faq.helpful_yes);
  assert.equal(after.helpful_no, faq.helpful_no + 1);
  assert.equal((await api.post(`/api/faq/${faq.id}/vote`, { body: { helpful: true, previous: "yes" } })).status, 400);
});

test("announcements: title up to 30 characters, message up to 1000", async () => {
  const admin = await staffToken(api, "admin");
  const long = await api.post("/api/admin/announcements", { token: admin, body: { title: "x".repeat(31), body: "y".repeat(1001) } });
  assert.equal(long.status, 400);
  assert.match(JSON.stringify(long.data), /30 characters/);
  assert.match(JSON.stringify(long.data), /1000 characters/);
  const ok = await api.post("/api/admin/announcements", { token: admin, body: { title: "x".repeat(30), body: "y".repeat(1000) } });
  assert.equal(ok.status, 201);
});
