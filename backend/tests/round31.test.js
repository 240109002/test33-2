// Round 31: "quality" checks on admin forms and deleting any document requirement.
const test = require("node:test");
const assert = require("node:assert/strict");
const { setupEnv, startServer, staffToken } = require("./helpers");

setupEnv();
let api;
test.before(async () => {
  api = await startServer();
});
test.after(async () => api.close());

test("faculty: code is English letters only, name has no digits or Cyrillic, description up to 1000", async () => {
  const admin = await staffToken(api, "admin");
  const bad = await api.post("/api/admin/faculties", { token: admin, body: { code: "AB1", name: "Факультет 2", description: "x".repeat(1001) } });
  assert.equal(bad.status, 400);
  assert.ok(bad.data.errors.code && bad.data.errors.name && bad.data.errors.description);
  const ok = await api.post("/api/admin/faculties", { token: admin, body: { code: "qa", name: "Quality Faculty", description: "Short text." } });
  assert.equal(ok.status, 201);
  assert.equal((await api.del(`/api/admin/faculties/${ok.data.id}`, { token: admin })).status, 200);
});

test("program: code must mix letters and digits; name must be English words", async () => {
  const admin = await staffToken(api, "admin");
  const fac = (await api.get("/api/admin/faculties", { token: admin })).data[0];
  for (const code of ["123456", "ABCDEF"]) {
    const r = await api.post("/api/admin/programs", { token: admin, body: { code, name: "Test Program", faculty_id: fac.id } });
    assert.equal(r.status, 400);
    assert.ok(r.data.errors.code, code);
  }
  const r = await api.post("/api/admin/programs", { token: admin, body: { code: "6B09901", name: "12345", faculty_id: fac.id } });
  assert.equal(r.status, 400);
  assert.ok(r.data.errors.name);
});

test("deadline, FAQ and checklist texts: English only, with limits", async () => {
  const admin = await staffToken(api, "admin");
  const dl = await api.post("/api/admin/deadlines", { token: admin, body: { title: "ываыва", description: "y".repeat(501) } });
  assert.equal(dl.status, 400);
  assert.ok(dl.data.errors.title && dl.data.errors.description);
  const faq = await api.post("/api/admin/faq", { token: admin, body: { question: "q".repeat(151), answer: "Ответ" } });
  assert.equal(faq.status, 400);
  assert.ok(faq.data.errors.question && faq.data.errors.answer);
  const req = await api.post("/api/admin/document-requirements", { token: admin, body: { code: "1abc", name: "Doc", description: "z".repeat(501) } });
  assert.equal(req.status, 400);
  assert.ok(req.data.errors.code && req.data.errors.description);
});

test("any document requirement can be deleted; with files it needs confirmation", async () => {
  const admin = await staffToken(api, "admin");
  const reqs = (await api.get("/api/admin/document-requirements", { token: admin })).data;
  const required = reqs.find((r) => r.is_required && !r.document_count);
  if (required) assert.equal((await api.del(`/api/admin/document-requirements/${required.id}`, { token: admin })).status, 200);
  const withFiles = reqs.find((r) => r.document_count);
  if (withFiles) {
    const first = await api.del(`/api/admin/document-requirements/${withFiles.id}`, { token: admin });
    assert.equal(first.status, 409);
    const sure = await api.del(`/api/admin/document-requirements/${withFiles.id}?with_files=1`, { token: admin });
    assert.equal(sure.status, 200);
    assert.equal(sure.data.files_deleted, withFiles.document_count);
  }
});

test("settings: address for originals is limited to 300 characters", async () => {
  const admin = await staffToken(api, "admin");
  const s = (await api.get("/api/admin/settings", { token: admin })).data;
  const r = await api.put("/api/admin/settings", { token: admin, body: { ...s, submission_address: "a".repeat(301) } });
  assert.equal(r.status, 400);
  assert.ok(r.data.errors.submission_address);
});
