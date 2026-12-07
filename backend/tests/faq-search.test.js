// Round 14: FAQ search (ranking, typos, Russian/Kazakh words), view and helpful counts, searches with
// no answer for the admin, and the assistant using the same search.
const test = require("node:test");
const assert = require("node:assert/strict");
const { setupEnv, startServer, staffToken } = require("./helpers");

setupEnv();

let api;
let admin;
test.before(async () => {
  api = await startServer();
  admin = await staffToken(api, "admin");
});
test.after(() => api.close());

const first = async (q) => (await api.get(`/api/faq?q=${encodeURIComponent(q)}`)).data[0];

test("search ranks the best answer first, forgives typos and understands Russian and Kazakh words", async () => {
  const all = (await api.get("/api/faq")).data;
  assert.ok(all.length >= 80, "platform questions were added by migrations 016, 017 and 019");
  assert.equal(new Set(all.map((f) => f.question)).size, all.length, "no question twice");
  assert.ok(all.some((f) => f.question === "How does the automatic document check work?"));

  assert.match((await first("grant")).question, /guarantee a grant/);
  assert.match((await first("dormitory")).question, /apply for a dormitory place/);
  assert.match((await first("submit application")).question, /When can I submit my application/);
  assert.match((await first("not receiving emails")).question, /do not receive the emails/);
  assert.match((await first("dedline")).question, /deadline/i);
  assert.match((await first("where do i see deadlnes")).question, /Where can I see my deadlines/);
  assert.match((await first("пароль забыл")).question, /forgot my password/);
  assert.match((await first("как сменить почту")).question, /change the email address/);
  assert.match((await first("ҰБТ")).question, /UNT/);
  assert.match((await first("фото не принимает")).question, /photo or scan not accepted/);
  const hit = await first("file format");
  assert.ok(hit.terms.includes("formats"), "matched words are returned for highlighting");
  assert.deepEqual((await api.get("/api/faq?q=xyzzy")).data, []);
  const docs = (await api.get("/api/faq?category=Account")).data;
  assert.ok(docs.length >= 3 && docs.every((f) => f.category === "Account"));
});

test("views, helpful votes and searches with no answer are counted for the admin", async () => {
  const id = (await first("password forgot")).id;
  assert.equal((await api.post(`/api/faq/${id}/view`)).status, 200);
  assert.equal((await api.post(`/api/faq/${id}/vote`, { body: { helpful: true } })).status, 200);
  assert.equal((await api.post(`/api/faq/${id}/vote`, { body: { helpful: false } })).status, 200);
  assert.equal((await api.post(`/api/faq/${id}/vote`, { body: { helpful: "yes" } })).status, 400);
  assert.equal((await api.post("/api/faq/999999/view")).status, 404);
  const row = (await api.get("/api/admin/faq", { token: admin })).data.find((f) => f.id === id);
  assert.deepEqual([row.view_count, row.helpful_yes, row.helpful_no], [1, 1, 1]);

  assert.equal((await api.post("/api/faq/missed", { body: { query: "Military department" } })).status, 201);
  await api.post("/api/faq/missed", { body: { query: "military department" } });
  assert.equal((await api.post("/api/faq/missed", { body: { query: "ab" } })).status, 400);
  const missed = (await api.get("/api/admin/faq/missed", { token: admin })).data;
  assert.deepEqual(missed[0].query, "military department");
  assert.equal(missed[0].times, 2);
  assert.equal((await api.get("/api/admin/faq/missed")).status, 401, "admins only");
});

test("the assistant answers with the best FAQ match, also for Russian questions", async () => {
  const res = await api.post("/api/assistant/ask", { body: { question: "как отключить уведомления на почту?" } });
  assert.equal(res.status, 200);
  assert.equal(res.data.source, "faq");
  assert.match(res.data.matched_question, /email notifications/);
  const none = await api.post("/api/assistant/ask", { body: { question: "xyzzy plugh" } });
  assert.equal(none.data.source, "none");
});
