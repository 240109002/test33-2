const test = require("node:test");
const assert = require("node:assert/strict");
const { setupEnv, startServer, registerApplicant, staffToken, pdfBuffer, pngBuffer, fileForm } = require("./helpers");

setupEnv();
let api;
let admin;
let officer;

test.before(async () => {
  api = await startServer();
  admin = await staffToken(api, "admin");
  officer = await staffToken(api, "officer");
});
test.after(async () => api.close());

const db = () => require("../db");
const reqId = (code) => db().prepare("SELECT id FROM document_requirements WHERE code = ?").get(code).id;
const subjectId = (code) => db().prepare("SELECT id FROM unt_subjects WHERE code = ?").get(code).id;
const programId = (code) => db().prepare("SELECT id FROM programs WHERE code = ?").get(code).id;

async function upload(token, code, buffer = pdfBuffer(), name = "file.pdf", type = "application/pdf") {
  return api.post("/api/documents/upload", { token, form: fileForm({ requirement_id: reqId(code) }, buffer, name, type) });
}
async function uploadAllRequired(token) {
  const checklist = (await api.get("/api/documents", { token })).data.checklist;
  for (const code of checklist.filter((i) => i.is_required).map((i) => i.code)) {
    const res = await upload(token, code);
    assert.equal(res.status, 201, `${code}: ${JSON.stringify(res.data)}`);
  }
}
async function saveUnt(token, total, s1 = "MATH", s2 = "INF", extra = {}) {
  return api.put("/api/me/unt", { token, body: { total_score: total, subject1_id: subjectId(s1), subject2_id: subjectId(s2), ...extra } });
}
async function readyApplicant(total = 110, s1 = "MATH", s2 = "INF") {
  const a = await registerApplicant(api);
  await uploadAllRequired(a.token);
  const unt = await saveUnt(a.token, total, s1, s2);
  assert.equal(unt.status, 200, JSON.stringify(unt.data));
  return a;
}

test("4. applicant uploads a valid document and sees it in the checklist", async () => {
  const { token } = await registerApplicant(api);
  const res = await upload(token, "identity", pngBuffer(), "id-card.png", "image/png");
  assert.equal(res.status, 201);
  assert.match(res.data.message, /validation passed/);
  const docs = await api.get("/api/documents", { token });
  const item = docs.data.checklist.find((i) => i.code === "identity");
  assert.equal(item.status, "under_review");
  assert.equal(item.document.file_name, "id-card.png");
  assert.ok(item.document.uploaded_at);
  const stored = db().prepare("SELECT file_path FROM documents WHERE id = ?").get(res.data.id).file_path;
  assert.match(stored, /^[0-9a-f-]{36}\.png$/, "random server-side file name");
  const file = await api.get(`/api/documents/${res.data.id}/file`, { token });
  assert.equal(file.status, 200);
  assert.equal(file.headers.get("content-type"), "image/png");
});

test("5. invalid formats, spoofed content and oversized uploads are rejected", async () => {
  const { token } = await registerApplicant(api);
  const exe = await upload(token, "identity", Buffer.from("MZ".padEnd(500, "x")), "virus.exe", "application/octet-stream");
  assert.equal(exe.status, 400);
  const spoofed = await upload(token, "identity", Buffer.from("<html>".padEnd(800, "x")), "fake.pdf", "application/pdf");
  assert.equal(spoofed.status, 400);
  assert.match(spoofed.data.error, /not a valid PDF/);
  const mismatch = await upload(token, "identity", pngBuffer(), "photo.pdf", "application/pdf");
  assert.equal(mismatch.status, 400);
  const big = await upload(token, "identity", Buffer.concat([pdfBuffer(), Buffer.alloc(10 * 1024 * 1024 + 10, 0x20)]), "big.pdf");
  assert.equal(big.status, 413);
  assert.match(big.data.error, /exceeds the 10 MB limit/);
  const empty = await upload(token, "identity", Buffer.from("%PDF-1.4"), "tiny.pdf");
  assert.equal(empty.status, 400);
  const none = await api.post("/api/documents/upload", { token, form: fileForm({ requirement_id: reqId("identity") }) });
  assert.equal(none.status, 400);
  assert.equal(db().prepare("SELECT COUNT(*) c FROM documents d JOIN applications a ON a.id = d.application_id JOIN users u ON u.id = a.user_id WHERE u.email = (SELECT email FROM users ORDER BY id DESC LIMIT 1)").get().c, 0);
});

test("documents are required before UNT results (configurable)", async () => {
  const { token } = await registerApplicant(api);
  const res = await saveUnt(token, 100);
  assert.equal(res.status, 400);
  assert.equal(res.data.code, "DOCUMENTS_FIRST");
});

test("6. applicant saves UNT results and profile subjects; same subject twice is refused", async () => {
  const { token } = await registerApplicant(api);
  await uploadAllRequired(token);
  const same = await saveUnt(token, 100, "MATH", "MATH");
  assert.equal(same.status, 400);
  assert.ok(same.data.errors.subject2_id);
  const unknown = await saveUnt(token, 100, "MATH", "CHEM");
  assert.equal(unknown.status, 400, "combination not in catalog");
  const sumMismatch = await saveUnt(token, 100, "MATH", "INF", { history_kz_score: 10, math_literacy_score: 5, reading_literacy_score: 5, profile1_score: 30, profile2_score: 30 });
  assert.equal(sumMismatch.status, 400);
  const tooHigh = await saveUnt(token, 141);
  assert.equal(tooHigh.status, 400);
  const ok = await saveUnt(token, 105, "MATH", "INF", { history_kz_score: 15, math_literacy_score: 8, reading_literacy_score: 7, profile1_score: 40, profile2_score: 35, certificate_number: "061002553", test_year: 2027 });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  const me = await api.get("/api/me", { token });
  assert.equal(me.data.unt.total_score, 105);
  assert.equal(me.data.unt.subject1_name, "Mathematics");
  assert.equal(me.data.unt.subject2_name, "Informatics");
  assert.equal(me.data.unt.status, "submitted");
  assert.equal(me.data.unt.certificate_number, "061002553", "leading zero is kept");
  assert.equal(me.data.unt.test_year, 2027);
  assert.equal(me.data.application.status, "unt_submitted");
});

test("UNT score: whole numbers 0–140 only, never clamped; test year 2027 only; certificate exactly 9 digits", async () => {
  const { token } = await registerApplicant(api);
  await uploadAllRequired(token);
  for (const bad of [141, 123123, -1, "-5", "12.5", "1e2", "abc", " ", "0x10", 99.9]) {
    const r = await saveUnt(token, bad);
    assert.equal(r.status, 400, `score ${JSON.stringify(bad)} must be rejected`);
    assert.ok(r.data.errors.total_score, `field error for ${JSON.stringify(bad)}`);
  }
  assert.match((await saveUnt(token, 141)).data.errors.total_score, /cannot be higher than 140/);
  assert.equal((await api.get("/api/me", { token })).data.unt, null, "nothing saved after rejected values");
  assert.equal((await saveUnt(token, 0)).status, 200, "0 is accepted");
  assert.equal((await saveUnt(token, 140)).status, 200, "140 is accepted");
  assert.equal((await saveUnt(token, "125")).status, 200, "digits as text are accepted");

  for (const year of [2026, 2015, 2028, "abcd"]) {
    const r = await saveUnt(token, 120, "MATH", "INF", { test_year: year });
    assert.equal(r.status, 400, `year ${year} rejected`);
    assert.match(r.data.errors.test_year, /Only 2027/);
  }
  const noYear = await saveUnt(token, 120);
  assert.equal(noYear.status, 200);
  assert.equal(noYear.data.view.unt.test_year, 2027, "2027 is stored even when the form sends no year");

  for (const cert of ["06100255", "0610025530", "06100255a", "061 002 553", "061-002-553", "UNT-2026/1"]) {
    const r = await saveUnt(token, 120, "MATH", "INF", { certificate_number: cert });
    assert.equal(r.status, 400, `certificate ${cert} rejected`);
    assert.match(r.data.errors.certificate_number, /exactly 9 digits/);
  }
  const good = await saveUnt(token, 120, "MATH", "INF", { certificate_number: "000123456", test_year: "2027" });
  assert.equal(good.status, 200);
  assert.equal(db().prepare("SELECT typeof(certificate_number) t, certificate_number c FROM unt_results ORDER BY updated_at DESC, id DESC LIMIT 1").get().c, "000123456");
  const opts = await api.get("/api/me/unt-options", { token });
  assert.equal(opts.data.max_total, 140);
  assert.equal(opts.data.test_year, 2027);
});

test("7 & 8. only SDU programs appear and incompatible combinations cannot select a program", async () => {
  const { token } = await readyApplicant(110, "MATH", "GEO");
  const all = await api.get("/api/programs?show=all", { token });
  assert.equal(all.status, 200);
  assert.equal(all.data.length, 34, "34 SDU programs");
  assert.ok(all.data.every((p) => p.code && p.faculty_name), "every program has code and faculty");
  assert.ok(!all.data.some((p) => /KBTU|KazNU|AITU|ENU|MNU/i.test(JSON.stringify(p))));
  const available = await api.get("/api/programs", { token });
  assert.ok(available.data.length > 0);
  assert.ok(
    available.data.every((p) => p.combinations.includes("Mathematics + Geography") || (p.entrance_exam && !p.combinations.length)),
    "only compatible programs (or exam-based ones without a UNT combination) by default"
  );
  const cs = all.data.find((p) => p.code === "6B06102");
  assert.equal(cs.available, false);
  assert.match(cs.unavailable_reasons.join(" "), /Subject combination mismatch/);
  const res = await api.put("/api/me/program", { token, body: { program_id: cs.id } });
  assert.equal(res.status, 400);
  assert.equal(res.data.code, "PROGRAM_UNAVAILABLE");
  const legacy = db().prepare("SELECT id FROM programs WHERE university <> 'Suleyman Demirel University'").get();
  if (legacy) assert.equal((await api.put("/api/me/program", { token, body: { program_id: legacy.id } })).status, 404);
});

test("9. faculty and program selections persist across requests (refresh)", async () => {
  const { token, data } = await readyApplicant(110, "MATH", "INF");
  const faculties = await api.get("/api/faculties", { token });
  assert.deepEqual(faculties.data.map((f) => f.name).sort(), ["Business School", "Education and Humanities", "Engineering and Natural Sciences", "Law and Social Sciences"]);
  const ens = faculties.data.find((f) => f.code === "ENS");
  assert.equal((await api.put("/api/me/faculty", { token, body: { faculty_id: ens.id } })).status, 200);
  const sel = await api.put("/api/me/program", { token, body: { program_id: programId("6B06105") } });
  assert.equal(sel.status, 200, JSON.stringify(sel.data));
  const relogin = await api.post("/api/auth/login", { body: { login: data.iin, password: data.password } });
  const me = await api.get("/api/me", { token: relogin.data.token });
  assert.equal(me.data.faculty.name, "Engineering and Natural Sciences");
  assert.equal(me.data.program.code, "6B06105");
  assert.equal(me.data.application.status, "program_selected");
});

test("official program data: corrected codes, official combinations and published thresholds kept as history", async () => {
  const { token } = await readyApplicant(110, "MATH", "PHYS");
  const all = (await api.get("/api/programs?show=all", { token })).data;
  const codes = all.map((p) => p.code);
  for (const code of ["6B01503", "6B01502", "6B01801"]) assert.ok(codes.includes(code), `official code ${code}`);
  for (const code of ["6B0150", "6B01506", "6B01802"]) assert.ok(!codes.includes(code), `old code ${code} corrected`);
  const is = all.find((p) => p.code === "6B06101");
  assert.deepEqual(is.combinations, ["Mathematics + Informatics"]);
  assert.equal(is.official_url, "https://sdu.edu.kz/ru/informasyonnye-sistemy/");
  assert.deepEqual([is.latest_published.grant_min_score, is.latest_published.paid_min_score], [120, 50]);
  assert.equal(is.latest_published.year, null, "the page does not state a year");
  assert.equal(is.rule.grant_min_score, null, "not stored as a confirmed current-year threshold");
  assert.equal(is.rule.paid_min_score, null);
  assert.equal(is.rule.data_status, "needs_verification");
  // Not the same value everywhere.
  const pairs = new Set(all.filter((p) => p.latest_published).map((p) => `${p.latest_published.grant_min_score}/${p.latest_published.paid_min_score}`));
  assert.ok(pairs.size > 5, "thresholds differ between programs");
  const physics = all.find((p) => p.code === "6B01503");
  assert.equal(physics.latest_published, null, "page could not be read, nothing invented");
  assert.equal(physics.rule.data_status, "missing");
  assert.ok(all.find((p) => p.code === "6B03205").entrance_exam, "journalism has a creative exam");
  const journalism = all.find((p) => p.code === "6B03205");
  assert.deepEqual(journalism.combinations, ["Kazakh Language + Kazakh Literature"], "journalism accepts one subject pair (round 10)");
});

test("10 & 11. eligibility categories A–E follow the stored thresholds and never guarantee a grant", async () => {
  const { token } = await readyApplicant(130, "MATH", "INF");
  const pid = programId("6B06102");
  await api.put("/api/me/program", { token, body: { program_id: pid } });
  let me = await api.get("/api/me", { token });
  // Thresholds only published without a year: cannot be determined, with an indicative comparison.
  assert.equal(me.data.assessment.category, "E");
  assert.equal(me.data.assessment.label, "Awaiting threshold verification");
  assert.deepEqual(me.data.assessment.thresholds, [], "unverified thresholds are not shown as current");
  assert.match(me.data.assessment.indicative.join(" "), /^Grant threshold: 120\./);
  assert.ok(!/year not stated|awarded competitively|not a grant|cannot give a result/i.test(JSON.stringify(me.data.assessment)));
  assert.equal(me.data.assessment.disclaimer, "Assessment is based on the published requirements currently available. Final admission and grant decisions are made by the university and the official grant competition.");

  const year = db().getSettings().current_admission_year;
  const src = "https://sdu.edu.kz/ru/komputernye-nauki-bakalavr-ru/";
  const noSource = await api.put(`/api/admin/programs/${pid}/rules/${year}`, { token: admin, body: { data_status: "verified", grant_min_score: 120, paid_min_score: 50 } });
  assert.equal(noSource.status, 400, "verified needs a source link");
  const rule = await api.put(`/api/admin/programs/${pid}/rules/${year}`, { token: admin, body: { data_status: "verified", grant_min_score: 120, paid_min_score: 50, source_url: src } });
  assert.equal(rule.status, 200, JSON.stringify(rule.data));
  assert.ok(rule.data.rule.verified_at);
  me = await api.get("/api/me", { token });
  assert.equal(me.data.assessment.category, "C");
  assert.equal(me.data.assessment.label, "Meets published threshold");
  assert.deepEqual(me.data.assessment.thresholds.map((t) => [t.kind, t.value, t.meets]), [["grant", 120, true], ["paid", 50, true]]);
  for (const text of [me.data.assessment.label, me.data.assessment.summary]) assert.ok(!/guaranteed grant|you will get a grant|grant is guaranteed/i.test(text));

  const check = (score, programCode = "6B06102") => api.get(`/api/eligibility/check?program_id=${programId(programCode)}&score=${score}`, { token });
  assert.equal((await check(130)).data.category, "C");
  assert.equal((await check(100)).data.category, "B");
  assert.equal((await check(40)).data.category, "D");
  assert.equal((await check(40)).data.status_label, "Below published threshold");
  assert.equal((await check(100)).data.status_label, "Meets published threshold");
  assert.equal((await check(141)).status, 400);
  assert.equal((await check("12.5")).status, 400);
  assert.equal((await check(130, "6B04101")).data.category, "D", "Math + Informatics does not match Economics");
  assert.match((await check(130, "6B04101")).data.reasons.join(" "), /Subject combination mismatch/);
  assert.equal((await check(130, "6B06103")).data.category, "E", "other program still unverified");
  assert.equal((await check(130, "6B06103")).data.status_label, "Awaiting threshold verification");
  assert.ok(!/E: |Cannot be determined/.test((await check(130, "6B06103")).data.status_label));

  // Grant threshold only (paid not stored) -> A
  await api.put(`/api/admin/programs/${pid}/rules/${year}`, { token: admin, body: { data_status: "verified", grant_min_score: 120, source_url: src } });
  assert.equal((await check(125)).data.category, "A");
  // Pedagogical program with a special exam stays E even with verified thresholds.
  const ped = programId("6B01504");
  await api.put(`/api/admin/programs/${ped}/rules/${year}`, { token: admin, body: { data_status: "verified", grant_min_score: 110, paid_min_score: 75, source_url: "https://sdu.edu.kz/ru/" } });
  const pedCheck = await check(130, "6B01504");
  assert.equal(pedCheck.data.category, "E");
  assert.match(pedCheck.data.missing_requirements.join(" "), /special pedagogical exam/i);
  assert.equal(pedCheck.data.status_label, "Additional review required");
  // Outdated data never counts.
  await api.put(`/api/admin/programs/${pid}/rules/${year}`, { token: admin, body: { data_status: "outdated", grant_min_score: 120, paid_min_score: 50, source_url: src } });
  assert.equal((await check(130)).data.category, "E");
  assert.equal(db().prepare("SELECT grant_confirmed FROM applications a JOIN users u ON u.id = a.user_id WHERE a.ent_score = 130").get().grant_confirmed, 0, "no automatic grant confirmation");
});

test("deadlines: no UNT-entry deadline, exact demo dates in order, personal checklist, retired milestones inactive", async () => {
  const year0 = () => db().getSettings().current_admission_year;
  const { token } = await registerApplicant(api);
  const me = await api.get("/api/me", { token });
  const list = me.data.deadlines;
  assert.ok(!list.some((d) => d.kind === "unt" || /UNT results entry/i.test(d.title)), "no UNT-entry deadline");
  const dated = list.filter((d) => d.due_date);
  assert.deepEqual(dated.map((d) => [d.title, d.due_date]), [
    ["Application submission and document upload", "2027-07-20"],
    ["Additional entrance examinations, where applicable", "2027-07-28"],
    ["Review of applications and admission status updates", "2027-08-10"],
    ["Dormitory applications", "2027-08-15"],
    ["Paid-study contract and payment arrangements", "2027-08-20"],
    ["Dormitory move-in", "2027-08-25"],
  ], "every deadline has an exact date, in ascending order");
  assert.ok(dated.every((d) => d.status === "unverified" && !d.official), "demo dates are never marked official");
  // Personal checklist, stored per user in the database.
  const sub = dated.find((d) => d.title === "Dormitory move-in");
  assert.equal((await api.put(`/api/me/deadlines/${sub.id}/done`, { token, body: { done: "yes" } })).status, 400);
  assert.equal((await api.put(`/api/me/deadlines/999999/done`, { token, body: { done: true } })).status, 404);
  const marked = await api.put(`/api/me/deadlines/${sub.id}/done`, { token, body: { done: true } });
  assert.equal(marked.status, 200);
  assert.ok(marked.data.deadlines.find((d) => d.id === sub.id).marked_done);
  const other = await registerApplicant(api);
  assert.ok(!(await api.get("/api/me", { token: other.token })).data.deadlines.find((d) => d.id === sub.id).marked_done, "marks are per applicant");
  assert.equal((await api.put(`/api/me/deadlines/${sub.id}/done`, { token: admin, body: { done: true } })).status, 403, "staff cannot use the applicant checklist");
  assert.ok(!(await api.put(`/api/me/deadlines/${sub.id}/done`, { token, body: { done: false } })).data.deadlines.find((d) => d.id === sub.id).marked_done);
  assert.ok(!list.some((d) => /Final documents and enrollment confirmation|Creative exam/.test(d.title)), "retired milestones hidden");
  assert.ok(db().prepare("SELECT COUNT(*) n FROM deadlines WHERE title = 'Final documents and enrollment confirmation' AND is_active = 0").get().n === 1, "retired milestone kept, inactive");
  const bad3 = await api.post("/api/admin/deadlines", { token: admin, body: { title: "X", status: "estimated", admission_year: year0() } });
  assert.equal(bad3.status, 400, "an estimate needs its period");
  const okEst = await api.post("/api/admin/deadlines", { token: admin, body: { title: "Orientation week", status: "estimated", estimated_period: "September 2027", admission_year: year0() } });
  assert.equal(okEst.status, 201, JSON.stringify(okEst.data));
  assert.ok(list.every((d) => d.status !== "confirmed" || (d.due_date && d.source_url)), "confirmed only with date and source");
  const year = db().getSettings().current_admission_year;
  const bad1 = await api.post("/api/admin/deadlines", { token: admin, body: { title: "X", status: "confirmed", admission_year: year } });
  assert.equal(bad1.status, 400);
  const bad2 = await api.post("/api/admin/deadlines", { token: admin, body: { title: "X", status: "tba", due_date: `${year}-07-01`, admission_year: year } });
  assert.equal(bad2.status, 400);
  const doc = await api.post("/api/admin/deadlines", { token: admin, body: { title: "Document upload deadline", kind: "documents", status: "unverified", due_date: `${year}-07-20`, admission_year: year } });
  assert.equal(doc.status, 201, JSON.stringify(doc.data));
  const after = (await api.get("/api/me", { token })).data.deadlines;
  const d = after.find((x) => x.id === doc.data.id);
  assert.equal(d.status_label, "Unverified");
  assert.ok(Number.isInteger(d.days_left));
  const datedAfter = after.filter((x) => x.due_date).map((x) => x.due_date);
  assert.deepEqual(datedAfter, [...datedAfter].sort(), "chronological");
  assert.ok(after.findIndex((x) => x.due_date) < after.findIndex((x) => !x.due_date), "dated items first, TBA after");
  const filtered = await api.get(`/api/admin/deadlines?year=${year + 5}`, { token: admin });
  assert.ok(filtered.data.every((x) => x.admission_year === null || x.admission_year === year + 5));
});

test("profile shows masked IIN and verification status from the database", async () => {
  const { token, data } = await registerApplicant(api);
  const p = await api.get("/api/profile", { token });
  assert.equal(p.data.iin_masked, "••••••••" + data.iin.slice(-4));
  assert.equal(p.data.verification.status, "not_started");
  assert.ok(p.data.created_at);
});

test("12 & 13. officer requests a correction; applicant sees the comment and a notification and can replace the file", async () => {
  const { token } = await registerApplicant(api);
  const up = await upload(token, "medical");
  const noComment = await api.patch(`/api/documents/${up.data.id}`, { token: officer, body: { action: "request_correction" } });
  assert.equal(noComment.status, 400, "comment required");
  const res = await api.patch(`/api/documents/${up.data.id}`, { token: officer, body: { action: "request_correction", comment: "Medical certificate needs to be replaced: it is expired." } });
  assert.equal(res.status, 200);
  const docs = await api.get("/api/documents", { token });
  const item = docs.data.checklist.find((i) => i.code === "medical");
  assert.equal(item.status, "correction_required");
  assert.equal(item.document.reviewer_comment, "Medical certificate needs to be replaced: it is expired.");
  assert.equal(item.can_upload, true);
  const notes = await api.get("/api/notifications", { token });
  assert.ok(notes.data.some((n) => /needs to be replaced/.test(n.message) && !n.is_read));
  const me = await api.get("/api/me", { token });
  assert.equal(me.data.application.status, "documents_correction");
  const replaced = await upload(token, "medical");
  assert.equal(replaced.status, 201);
  const after = (await api.get("/api/documents", { token })).data.checklist.find((i) => i.code === "medical");
  assert.equal(after.status, "under_review");
  assert.equal(after.versions, 2);
  assert.equal((await api.patch(`/api/documents/${up.data.id}`, { token: officer, body: { action: "approve" } })).status, 409, "old version cannot be reviewed");
  const unread = (await api.get("/api/notifications/unread-count", { token })).data.unread;
  assert.ok(unread > 0);
  await api.post("/api/notifications/read-all", { token });
  assert.equal((await api.get("/api/notifications/unread-count", { token })).data.unread, 0);
});

test("14. applicants cannot access another applicant's documents or application", async () => {
  const a = await registerApplicant(api);
  const b = await registerApplicant(api);
  const up = await upload(a.token, "identity");
  assert.equal((await api.get(`/api/documents/${up.data.id}/file`, { token: b.token })).status, 404);
  assert.equal((await api.get(`/api/documents/${up.data.id}/history`, { token: b.token })).status, 404);
  assert.equal((await api.del(`/api/documents/${up.data.id}`, { token: b.token })).status, 404);
  assert.equal((await api.get(`/api/documents/${up.data.id}/file`)).status, 401);
  const bDocs = await api.get("/api/documents", { token: b.token });
  assert.ok(bDocs.data.checklist.every((i) => !i.document));
  const appId = db().prepare("SELECT id FROM applications WHERE user_id = ?").get(a.user.id).id;
  assert.equal((await api.get(`/api/officer/applications/${appId}`, { token: b.token })).status, 403);
  // The assistant only uses the caller's own data.
  const ask = await api.post("/api/assistant/ask", { token: b.token, body: { question: "What documents do I still need to upload?" } });
  assert.match(ask.data.answer, /Identity document/);
});

test("15. applicants cannot perform officer or administrator actions", async () => {
  const a = await registerApplicant(api);
  const up = await upload(a.token, "identity");
  assert.equal((await api.patch(`/api/documents/${up.data.id}`, { token: a.token, body: { action: "approve" } })).status, 403);
  assert.equal((await api.get("/api/officer/applications", { token: a.token })).status, 403);
  const appId = db().prepare("SELECT id FROM applications WHERE user_id = ?").get(a.user.id).id;
  assert.equal((await api.post(`/api/officer/applications/${appId}/transition`, { token: a.token, body: { to: "accepted" } })).status, 403);
  for (const [method, url] of [["get", "/api/admin/badges"], ["post", "/api/admin/programs"], ["post", "/api/admin/faq"], ["put", "/api/admin/settings"], ["post", "/api/admin/deadlines"]]) {
    assert.equal((await api[method](url, { token: a.token, body: {} })).status, 403, url);
  }
  assert.equal((await api.post("/api/admin/faq", { token: officer, body: { question: "q", answer: "a" } })).status, 403, "officer is not admin");
});

test("applicant cannot accept their own application; transitions are validated and recorded", async () => {
  const a = await readyApplicant(110, "MATH", "INF");
  await api.put("/api/me/program", { token: a.token, body: { program_id: programId("6B06101") } });
  const submit = await api.post("/api/me/submit", { token: a.token });
  assert.equal(submit.status, 200, JSON.stringify(submit.data));
  assert.equal(submit.data.view.application.status, "eligibility_review");
  assert.equal(submit.data.view.application.locked, true);

  const appId = submit.data.view.application.id;
  const early = await api.post(`/api/officer/applications/${appId}/transition`, { token: officer, body: { to: "accepted" } });
  assert.equal(early.status, 400, "cannot accept before the documents are approved and UNT results verified");
  assert.equal(early.data.blockers.length, 2, JSON.stringify(early.data));
  const before = await api.get(`/api/officer/applications/${appId}`, { token: officer });
  assert.deepEqual(before.data.transitions.map((t) => t.to).sort(), ["accepted", "documents_correction", "rejected"], "one review step: decide or return");
  assert.ok(before.data.transitions.find((t) => t.to === "accepted").blocked.length, "Accept shows why it is not possible yet");
  assert.equal(before.data.application.status_label, "Under review");
  assert.equal((await api.post(`/api/officer/applications/${appId}/transition`, { token: officer, body: { to: "documents_correction" } })).status, 400, "comment required");
  const ret = await api.post(`/api/officer/applications/${appId}/transition`, { token: officer, body: { to: "documents_correction", comment: "Please upload a clearer school certificate." } });
  assert.equal(ret.status, 200);
  let me = await api.get("/api/me", { token: a.token });
  assert.equal(me.data.application.status, "documents_correction");
  assert.equal(me.data.application.correction_comment, "Please upload a clearer school certificate.");
  assert.equal(me.data.can_submit, true);
  assert.equal((await api.post("/api/me/submit", { token: a.token })).status, 200);

  const detail = await api.get(`/api/officer/applications/${appId}`, { token: officer });
  for (const item of detail.data.documents.filter((d) => d.document)) await api.patch(`/api/documents/${item.document.id}`, { token: officer, body: { action: "approve" } });
  await api.patch(`/api/officer/applications/${appId}/unt`, { token: officer, body: { action: "verify" } });
  assert.equal((await api.post(`/api/officer/applications/${appId}/transition`, { token: officer, body: { to: "accepted", final_funding: "other" } })).status, 400, "funding is a grant or paid study");
  const accept = await api.post(`/api/officer/applications/${appId}/transition`, { token: officer, body: { to: "accepted", final_funding: "paid", comment: "Admitted" } });
  assert.equal(accept.status, 200, JSON.stringify(accept.data));
  const done = await api.post(`/api/officer/applications/${appId}/transition`, { token: officer, body: { to: "enrollment_completed" } });
  assert.equal(done.status, 200, JSON.stringify(done.data));
  me = await api.get("/api/me", { token: a.token });
  assert.equal(me.data.application.status, "enrollment_completed");
  assert.equal(me.data.application.editable, false);
  assert.equal((await api.put("/api/me/program", { token: a.token, body: { program_id: programId("6B06102") } })).status, 409, "decided: no more changes");
  assert.equal((await upload(a.token, "other")).status, 409, "decided: no more uploads");
  assert.equal(me.data.progress.percent, 100);
  assert.ok(me.data.history.length >= 6);
  assert.ok(me.data.history.some((h) => h.to_status === "accepted" && h.actor_role === "officer"));
  const notes = await api.get("/api/notifications", { token: a.token });
  assert.ok(notes.data.some((n) => n.message === "All documents approved. Enrollment completed."));
});

test("a submitted application can be changed until the decision; the change takes it back from review", async () => {
  const a = await readyApplicant(110, "MATH", "INF");
  await api.put("/api/me/program", { token: a.token, body: { program_id: programId("6B06101") } });
  const submit = await api.post("/api/me/submit", { token: a.token });
  assert.equal(submit.data.view.application.under_review, true);
  assert.equal(submit.data.view.application.editable, true);
  const appId = submit.data.view.application.id;

  const same = await api.put("/api/me/program", { token: a.token, body: { program_id: programId("6B06101") } });
  assert.equal(same.status, 200);
  assert.equal(same.data.reopened, false, "choosing the same program changes nothing");
  assert.equal(same.data.view.application.status, "eligibility_review");

  const changed = await api.put("/api/me/program", { token: a.token, body: { program_id: programId("6B06102") } });
  assert.equal(changed.status, 200, JSON.stringify(changed.data));
  assert.equal(changed.data.reopened, true);
  assert.equal(changed.data.view.application.status, "program_selected", "back from review");
  assert.equal(changed.data.view.application.locked, false);
  assert.equal(changed.data.view.program.code, "6B06102");
  assert.equal(changed.data.view.can_submit, true);
  const row = db().prepare("SELECT comment, actor_role FROM application_status_history WHERE application_id = ? ORDER BY id DESC LIMIT 1").get(appId);
  assert.equal(row.actor_role, "applicant");
  assert.match(row.comment, /change the program/);
  const notes = await api.get("/api/notifications", { token: a.token });
  assert.ok(notes.data.some((n) => n.title === "Submit your application again"));

  assert.equal((await api.post("/api/me/submit", { token: a.token })).status, 200, "submitted again");
  const unt = await saveUnt(a.token, 120);
  assert.equal(unt.status, 200, JSON.stringify(unt.data));
  assert.equal(unt.data.reopened, true, "new UNT results take it back from review too");
  assert.equal(unt.data.view.application.status, "program_selected");
});

test("asking to correct a document during the review returns the application to the applicant", async () => {
  const a = await readyApplicant(110, "MATH", "INF");
  await api.put("/api/me/program", { token: a.token, body: { program_id: programId("6B06101") } });
  const submit = await api.post("/api/me/submit", { token: a.token });
  const appId = submit.data.view.application.id;
  const detail = await api.get(`/api/officer/applications/${appId}`, { token: officer });
  const photo = detail.data.documents.find((d) => d.code === "photo").document;
  const r = await api.patch(`/api/documents/${photo.id}`, { token: officer, body: { action: "request_correction", comment: "Plain background, please." } });
  assert.equal(r.status, 200);
  let me = await api.get("/api/me", { token: a.token });
  assert.equal(me.data.application.status, "documents_correction", "returned to the applicant");
  assert.match(me.data.application.correction_comment, /Plain background/);
  const officerView = await api.get(`/api/officer/applications/${appId}`, { token: officer });
  assert.ok(!officerView.data.transitions.some((t) => t.to === "accepted"), "no decision while the applicant is correcting");
  const notes = (await api.get("/api/notifications", { token: a.token })).data;
  assert.equal(notes.filter((n) => /Plain background/.test(n.message)).length, 1, "one notification, not two");
  assert.equal((await upload(a.token, "identity")).status, 201, "files waiting for review can be replaced too");
  const fixed = await upload(a.token, "photo", pngBuffer(), "photo.png", "image/png");
  assert.equal(fixed.status, 201, JSON.stringify(fixed.data));
  assert.equal((await api.post("/api/me/submit", { token: a.token })).status, 200, "submitted again after the fix");
  me = await api.get("/api/me", { token: a.token });
  assert.equal(me.data.application.status, "eligibility_review");
  assert.equal(me.data.documents.find((d) => d.code === "photo").status, "under_review");
  const untFix = await api.patch(`/api/officer/applications/${appId}/unt`, { token: officer, body: { action: "request_correction", comment: "The certificate shows another score." } });
  assert.equal(untFix.status, 200);
  assert.equal(untFix.data.application.status, "documents_correction", "a UNT correction also returns it");
});

test("an officer who rejected a document by mistake can approve it again and the application is back under review", async () => {
  const a = await readyApplicant(110, "MATH", "INF");
  await api.put("/api/me/program", { token: a.token, body: { program_id: programId("6B06101") } });
  const appId = (await api.post("/api/me/submit", { token: a.token })).data.view.application.id;
  const detail = await api.get(`/api/officer/applications/${appId}`, { token: officer });
  const id = detail.data.documents.find((d) => d.code === "identity").document;
  assert.equal((await api.patch(`/api/documents/${id.id}`, { token: officer, body: { action: "reject", comment: "Not readable." } })).status, 200);
  let view = (await api.get(`/api/officer/applications/${appId}`, { token: officer })).data;
  assert.equal(view.application.status, "documents_correction");
  const withdraw = view.transitions.find((t) => t.to === "eligibility_review");
  assert.ok(withdraw && withdraw.blocked && /correction or rejected/.test(withdraw.blocked.join(" ")), "withdraw is offered but blocked while the document is rejected");
  const early = await api.post(`/api/officer/applications/${appId}/transition`, { token: officer, body: { to: "eligibility_review" } });
  assert.equal(early.status, 400, "cannot withdraw while something still needs fixing");
  assert.equal((await api.patch(`/api/documents/${id.id}`, { token: officer, body: { action: "approve" } })).status, 200);
  let me = (await api.get("/api/me", { token: a.token })).data;
  assert.equal(me.application.status, "eligibility_review", "approving it again takes the application back to review");
  assert.ok(!me.application.correction_requested && !me.application.correction_comment, "the correction banner is cleared");
  const notes = (await api.get("/api/notifications", { token: a.token })).data;
  assert.ok(notes.some((n) => /withdrew its correction request/.test(n.message)), "the applicant is told nothing needs fixing");
  view = (await api.get(`/api/officer/applications/${appId}`, { token: officer })).data;
  assert.ok(view.transitions.some((t) => t.to === "accepted"), "the officer can decide again");
  // The same for the UNT results
  assert.equal((await api.patch(`/api/officer/applications/${appId}/unt`, { token: officer, body: { action: "request_correction", comment: "Check the score." } })).data.application.status, "documents_correction");
  const verified = await api.patch(`/api/officer/applications/${appId}/unt`, { token: officer, body: { action: "verify" } });
  assert.equal(verified.data.application.status, "eligibility_review", "verifying the UNT results again also takes it back to review");
  // Before the applicant ever submitted, approving does not push the application into review
  const b = await readyApplicant(110, "MATH", "INF");
  const bDocs = (await api.get("/api/documents", { token: b.token })).data.checklist;
  const bId = bDocs.find((d) => d.code === "identity").document.id;
  await api.patch(`/api/documents/${bId}`, { token: officer, body: { action: "reject", comment: "Blurry." } });
  await api.patch(`/api/documents/${bId}`, { token: officer, body: { action: "approve" } });
  assert.notEqual((await api.get("/api/me", { token: b.token })).data.application.status, "eligibility_review", "an unsubmitted application stays with the applicant");
});

test("17. progress is calculated from database state", async () => {
  const { token } = await registerApplicant(api);
  const p0 = (await api.get("/api/me", { token })).data.progress.percent;
  assert.equal(p0, 5);
  await upload(token, "identity");
  const p1 = (await api.get("/api/me", { token })).data.progress.percent;
  assert.equal(p1, 10, "1 of 5 required documents = 5 of 25 points");
  for (const code of ["unt_certificate", "school_certificate", "photo", "medical"]) await upload(token, code);
  const p2 = (await api.get("/api/me", { token })).data;
  assert.equal(p2.progress.percent, 30);
  await saveUnt(token, 100);
  const p3 = (await api.get("/api/me", { token })).data.progress.percent;
  assert.equal(p3, 45);
  assert.ok(p3 < 100);
});

test("16. administrator manages programs, combinations, deadlines and document requirements", async () => {
  const faculty = db().prepare("SELECT id FROM faculties WHERE code = 'ENS'").get().id;
  const combo = await api.post("/api/admin/combinations", { token: admin, body: { subject1_id: subjectId("CHEM"), subject2_id: subjectId("PHYS") } });
  assert.equal(combo.status, 201);
  const dupCombo = await api.post("/api/admin/combinations", { token: admin, body: { subject1_id: subjectId("CHEM"), subject2_id: subjectId("PHYS") } });
  assert.equal(dupCombo.status, 400);
  const prog = await api.post("/api/admin/programs", { token: admin, body: { code: "6B07199", name: "Test Engineering", faculty_id: faculty, combination_ids: [combo.data.id], study_formats: "Full-time" } });
  assert.equal(prog.status, 201, JSON.stringify(prog.data));
  const dup = await api.post("/api/admin/programs", { token: admin, body: { code: "6B07199", name: "Dup", faculty_id: faculty } });
  assert.equal(dup.status, 400);
  const req = await api.post("/api/admin/document-requirements", { token: admin, body: { code: "military_id", name: "Military registration certificate", is_required: 1 } });
  assert.equal(req.status, 201);
  const dl = await api.post("/api/admin/deadlines", { token: admin, body: { title: "Test deadline", due_date: "2027-07-01", kind: "documents" } });
  assert.equal(dl.status, 201);
  assert.equal((await api.put(`/api/admin/deadlines/${dl.data.id}`, { token: admin, body: { title: "Moved deadline", due_date: "2027-07-05", kind: "documents" } })).status, 200);
  const badDate = await api.post("/api/admin/deadlines", { token: admin, body: { title: "x", due_date: "2027-02-30" } });
  assert.equal(badDate.status, 400);

  const a = await registerApplicant(api);
  const docs = await api.get("/api/documents", { token: a.token });
  assert.ok(docs.data.checklist.some((i) => i.name === "Military registration certificate" && i.status === "missing"), "new requirement appears as missing");
  const me = await api.get("/api/me", { token: a.token });
  assert.ok(me.data.deadlines.some((d) => d.title === "Moved deadline" && d.due_date === "2027-07-05"));

  const faq = await api.post("/api/admin/faq", { token: admin, body: { question: "Is there a shuttle bus to campus?", answer: "Yes, see the campus page.", category: "Campus" } });
  assert.equal(faq.status, 201);
  const search = await api.get("/api/faq?q=shuttle");
  assert.equal(search.data.length, 1);

  const used = programId("6B06101");
  db().prepare("UPDATE applications SET program_id = ? WHERE id = (SELECT MIN(id) FROM applications)").run(used);
  assert.equal((await api.del(`/api/admin/programs/${used}`, { token: admin })).status, 409, "referenced program cannot be deleted");
  assert.equal((await api.del(`/api/admin/programs/${prog.data.id}`, { token: admin })).status, 200);
  const audit = await api.get("/api/admin/audit", { token: admin });
  assert.ok(audit.data.rows.some((r) => r.action === "program_created"));
});

test("dormitory capacity cannot be overbooked", async () => {
  await api.put("/api/admin/settings", { token: admin, body: { ...db().getSettings(), dorm_total_spots: db().getSettings().dorm_taken_spots + 1 } });
  const ids = [];
  for (let i = 0; i < 2; i++) {
    const a = await readyApplicant(110, "MATH", "INF");
    await api.put("/api/me/program", { token: a.token, body: { program_id: programId("6B06101") } });
    const dorm = await api.post("/api/me/dorm", { token: a.token });
    assert.equal(dorm.status, 200, JSON.stringify(dorm.data));
    ids.push(db().prepare("SELECT id FROM applications WHERE user_id = ?").get(a.user.id).id);
  }
  assert.equal((await api.patch(`/api/officer/dorm/${ids[0]}`, { token: officer, body: { action: "approve" } })).status, 200);
  const second = await api.patch(`/api/officer/dorm/${ids[1]}`, { token: officer, body: { action: "approve" } });
  assert.equal(second.status, 409);
  const s = db().getSettings();
  assert.ok(s.dorm_taken_spots <= s.dorm_total_spots);
});

test("officer list is paginated and filterable", async () => {
  const page = await api.get("/api/officer/applications?page=1&page_size=5", { token: officer });
  assert.equal(page.status, 200);
  assert.equal(page.data.rows.length, 5);
  assert.ok(page.data.total > 5);
  const filtered = await api.get("/api/officer/applications?status=enrollment_completed", { token: officer });
  assert.ok(filtered.data.rows.every((r) => r.status === "enrollment_completed"));
  const summary = await api.get("/api/officer/summary", { token: officer });
  assert.equal(summary.data.statuses.find((s) => s.status === "enrollment_completed").count, filtered.data.total);
  const queue = await api.get("/api/officer/documents?status=under_review", { token: officer });
  assert.ok(queue.data.rows.every((r) => r.status === "under_review"));
});

test("upload keeps non-Latin file names (Cyrillic) readable", async () => {
  const { token } = await registerApplicant(api);
  const res = await upload(token, "identity", pngBuffer(), "паспорт удостоверение.png", "image/png");
  assert.equal(res.status, 201);
  const docs = await api.get("/api/documents", { token });
  assert.equal(docs.data.checklist.find((i) => i.code === "identity").document.file_name, "паспорт удостоверение.png");
});

test("profile photo is private: owner uploads, views and removes it; only images are accepted", async () => {
  const a = await registerApplicant(api);
  const b = await registerApplicant(api);
  assert.equal((await api.get("/api/profile/avatar", { token: a.token })).status, 404, "no photo yet");
  const bad = await api.put("/api/profile/avatar", { token: a.token, form: fileForm({}, pdfBuffer(), "me.png", "image/png") });
  assert.equal(bad.status, 400, "a PDF renamed to .png is rejected");
  const png = pngBuffer();
  const put = await api.put("/api/profile/avatar", { token: a.token, form: fileForm({}, png, "me.png", "image/png") });
  assert.equal(put.status, 200, JSON.stringify(put.data));
  assert.equal(put.data.has_avatar, true);
  const got = await api.get("/api/profile/avatar", { token: a.token });
  assert.equal(got.status, 200);
  assert.equal(got.headers.get("content-type"), "image/png");
  assert.ok(got.data.equals(png), "the stored photo comes back unchanged");
  assert.equal((await api.get("/api/profile/avatar", { token: b.token })).status, 404, "another user only ever gets their own photo");
  assert.equal((await api.get("/api/profile/avatar")).status, 401, "not public");
  const stored = db().prepare("SELECT avatar_file FROM users WHERE id = ?").get(a.user.id).avatar_file;
  assert.ok(stored && !stored.includes("/"));
  const del = await api.del("/api/profile/avatar", { token: a.token });
  assert.equal(del.data.has_avatar, false);
  assert.equal((await api.get("/api/profile/avatar", { token: a.token })).status, 404);
});

test("round 10: changing the profile subjects clears the faculty and program; the same pair keeps them", async () => {
  const a = await readyApplicant(110, "MATH", "INF");
  const chosen = await api.put("/api/me/program", { token: a.token, body: { program_id: programId("6B06101") } });
  assert.equal(chosen.status, 200, JSON.stringify(chosen.data));
  assert.ok(chosen.data.view.faculty && chosen.data.view.program);

  const sameSubjects = await saveUnt(a.token, 115, "MATH", "INF");
  assert.equal(sameSubjects.data.choice_reset, false);
  assert.ok(sameSubjects.data.view.program, "a new score with the same subjects keeps the choice");

  const changed = await saveUnt(a.token, 115, "MATH", "PHYS");
  assert.equal(changed.status, 200);
  assert.equal(changed.data.choice_reset, true);
  assert.equal(changed.data.view.faculty, null, "faculty cleared");
  assert.equal(changed.data.view.program, null, "program cleared");
  const titles = db().prepare("SELECT title FROM notifications WHERE user_id = ?").all(a.user.id).map((n) => n.title);
  assert.ok(titles.includes("Choose your faculty and program again"));
});

test("round 10: Multimedia and AI Journalism accepts only Kazakh Language + Kazakh Literature", async () => {
  const other = await readyApplicant(110, "MATH", "INF");
  const list = (await api.get("/api/programs?show=all", { token: other.token })).data;
  assert.equal(list.find((p) => p.code === "6B03205").available, false);
  const refused = await api.put("/api/me/program", { token: other.token, body: { program_id: programId("6B03205") } });
  assert.equal(refused.status, 400, "the server refuses it for other subject pairs");

  const kz = await readyApplicant(110, "KZL", "KZLIT");
  const kzList = (await api.get("/api/programs", { token: kz.token })).data;
  const journalism = kzList.find((p) => p.code === "6B03205");
  assert.ok(journalism && journalism.available, "available for the Kazakh pair");
  assert.ok(journalism.entrance_exam, "the creative exam stays as an extra requirement");
});
