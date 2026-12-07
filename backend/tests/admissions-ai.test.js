const { createServer } = require("node:http");
const { once } = require("node:events");
const { before, after, test } = require("node:test");
const assert = require("node:assert/strict");
const { setupEnv, startServer, registerApplicant, fileForm, pdfBuffer } = require("./helpers");

let api;
let model;
let modelStatus = 200;
let classifyReply = "documents";
let composeReply = "";
const calls = [];

before(async () => {
  setupEnv();
  process.env.AI_DOC_CHECK = "off";
  process.env.ADMISSIONS_AI_MODEL = "test-model";
  process.env.ADMISSIONS_AI_API_KEY = "test-key";
  model = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const json = JSON.parse(body);
    calls.push({ path: req.url, authorization: req.headers.authorization, body: json });
    const system = json.messages[0].content;
    // The answer step gets the FAQ facts; the classify step gets the label (and FAQ numbers when asked for).
    const content = system.startsWith("You are the AI assistant") ? composeReply : classifyReply;
    res.writeHead(modelStatus, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ choices: [{ message: { content } }] }));
  });
  model.listen(0, "127.0.0.1");
  await once(model, "listening");
  process.env.ADMISSIONS_AI_BASE_URL = `http://127.0.0.1:${model.address().port}/v1`;
  api = await startServer();
});

after(async () => {
  if (api) await api.close();
  if (model) await new Promise((resolve) => model.close(resolve));
});

test("classifies a free-form question and uses only the caller's latest document checklist", async () => {
  const first = await registerApplicant(api);
  const second = await registerApplicant(api);
  const ask = (token) => api.post("/api/assistant/ask", {
    token,
    body: { question: "Что ещё осталось донести? 123456789012 demo@example.test", userId: first.user.id },
  });
  const beforeUpload = await ask(first.token);
  assert.equal(beforeUpload.status, 200);
  assert.equal(beforeUpload.data.mode, "model");
  assert.match(beforeUpload.data.answer, /Identity document/);
  assert.equal(beforeUpload.data.link.href, "#/documents");
  assert.equal(calls[0].path, "/v1/chat/completions");
  assert.equal(calls[0].authorization, "Bearer test-key");
  assert.equal(calls[0].body.model, "test-model");
  assert.equal(calls[0].body.messages[1].content, "Что ещё осталось донести? [number] [email]");

  const { id } = require("../db").prepare("SELECT id FROM document_requirements WHERE code = 'identity'").get();
  const upload = await api.post("/api/documents/upload", {
    token: first.token,
    form: fileForm({ requirement_id: id }, pdfBuffer(), "identity.pdf"),
  });
  assert.equal(upload.status, 201);
  assert.doesNotMatch((await ask(first.token)).data.answer, /Identity document/);
  assert.match((await ask(second.token)).data.answer, /Identity document/);
});

test("uses the local answer when the model fails and keeps guest questions on the public FAQ", async () => {
  const applicant = await registerApplicant(api);
  const beforeGuest = calls.length;
  const guest = await api.post("/api/assistant/ask", { body: { question: "What is my application status?" } });
  assert.notEqual(guest.data.source, "your_application");
  assert.equal(calls.length, beforeGuest);

  modelStatus = 503;
  const fallback = await api.post("/api/assistant/ask", {
    token: applicant.token,
    body: { question: "Какие документы мне ещё нужны?" },
  });
  assert.equal(fallback.data.mode, "fallback");
  assert.match(fallback.data.answer, /Identity document/);
});

test("general questions: the model picks FAQ entries and writes the answer only from them, in the user's language", async () => {
  modelStatus = 200;
  const applicant = await registerApplicant(api);
  const faq = (await api.get("/api/faq")).data;
  const dormIndex = faq.findIndex((f) => f.question === "How do I apply for a dormitory place?") + 1;
  classifyReply = `faq | ${dormIndex}`;
  composeReply = "Откройте раздел Dormitory и отправьте заявку.";
  const before = calls.length;
  const res = await api.post("/api/assistant/ask", {
    token: applicant.token,
    body: { question: "Как получить место в общежитии?", history: [{ q: "Привет", a: "Здравствуйте!" }] },
  });
  assert.equal(res.status, 200);
  assert.equal(res.data.mode, "model");
  assert.equal(res.data.source, "faq");
  assert.equal(res.data.answer, composeReply);
  assert.ok(res.data.related.includes(faq[dormIndex - 1].id));
  const [classifyCall, composeCall] = calls.slice(before);
  assert.match(classifyCall.body.messages[0].content, /How do I apply for a dormitory place\?/, "the FAQ questions are listed for the model");
  assert.match(composeCall.body.messages[0].content, /Facts:[\s\S]*dormitory/i, "the answer is grounded in the FAQ text");
  assert.equal(composeCall.body.messages.at(-1).content, "Как получить место в общежитии?");
  assert.equal(composeCall.body.messages.length, 4, "the earlier turn is passed for follow-up questions");

  // The model is down while writing: the published FAQ answer is used.
  composeReply = "";
  const plain = await api.post("/api/assistant/ask", { token: applicant.token, body: { question: "How do I apply for a dormitory place?" } });
  assert.equal(plain.data.source, "faq");
  assert.match(plain.data.answer, /Applying is optional/);
  classifyReply = "documents";
});

test("questions about the applicant's own data are recognised even when the model says faq", async () => {
  modelStatus = 200;
  classifyReply = "faq | 1";
  composeReply = "";
  const applicant = await registerApplicant(api);
  const ask = async (question) => (await api.post("/api/assistant/ask", { token: applicant.token, body: { question } })).data;
  const name = await ask("what is my name");
  assert.equal(name.source, "your_application");
  assert.match(name.answer, /Your name in your profile is/);
  assert.match((await ask("my unt score?")).answer, /UNT results are not complete/);
  assert.match((await ask("какой у меня балл ЕНТ?")).answer, /UNT results/);
  assert.equal((await ask("am i grant or paid?")).link.href, "#/unt");
  assert.equal((await ask("Which file formats can I upload?")).source, "faq", "general questions still use the FAQ");
  classifyReply = "documents";
});

test("questions that are not about SDU admission are declined, not answered", async () => {
  modelStatus = 200;
  const applicant = await registerApplicant(api);
  const ask = async (question) => (await api.post("/api/assistant/ask", { token: applicant.token, body: { question } })).data;

  // Caught by the rule before the model is asked.
  classifyReply = "documents";
  composeReply = "def bubble_sort(arr): ...";
  const before = calls.length;
  for (const q of ["write bubble sort", "write merge code", "what is the weather today", "напиши код на питоне"]) {
    const res = await ask(q);
    assert.equal(res.source, "offtopic", q);
    assert.doesNotMatch(res.answer, /def |bubble/i, q);
    assert.equal(res.link, undefined, q);
  }
  assert.match((await ask("какая погода сегодня")).answer, /поступлением в SDU/);
  assert.equal(calls.length, before, "the model is not asked at all");

  // The model labels the question offtopic.
  classifyReply = "offtopic | 0";
  assert.equal((await ask("who won the world cup")).source, "offtopic");

  // The model is unsure, but the answer step refuses.
  classifyReply = "faq | 3";
  composeReply = "OFFTOPIC";
  assert.equal((await ask("tell me about the history of rome")).source, "offtopic");

  // Admission questions still work.
  composeReply = "";
  classifyReply = "faq | 0";
  assert.equal((await ask("How do I apply for a dormitory place?")).source, "faq");
  classifyReply = "documents";
});
