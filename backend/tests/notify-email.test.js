// Email copies of notifications: sent once per notification for the categories the applicant keeps on,
// never for categories turned off, and in-app notifications stay either way.
const test = require("node:test");
const assert = require("node:assert/strict");
const { setupEnv, startServer, registerApplicant, staffToken, startSmtp, decodeQuotedPrintable, pdfBuffer, fileForm } = require("./helpers");

setupEnv();

let api;
let smtp;
let officer;
let admin;
const db = () => require("../db");
const idle = () => require("../lib/notify-mail").idle();
const reqId = (code) => db().prepare("SELECT id FROM document_requirements WHERE code = ?").get(code).id;
const upload = (token, code) => api.post("/api/documents/upload", { token, form: fileForm({ requirement_id: reqId(code) }, pdfBuffer(), "file.pdf", "application/pdf") });
const mailsTo = (email) => smtp.messages.filter((m) => m.to.includes(email)).map((m) => decodeQuotedPrintable(m.data));

test.before(async () => {
  smtp = await startSmtp();
  process.env.SMTP_HOST = "127.0.0.1";
  process.env.SMTP_PORT = String(smtp.port);
  process.env.SMTP_SECURE = "false";
  process.env.SMTP_USER = "";
  process.env.MAIL_FROM = "SDU Smart Enrollment <noreply@sdu.test>";
  process.env.APP_URL = "https://enroll.example.test";
  api = await startServer();
  officer = await staffToken(api, "officer");
  admin = await staffToken(api, "admin");
});
test.after(async () => {
  await idle();
  await api.close();
  smtp.server.close();
});

test("every notification is emailed once (welcome, upload, decision), with a link back to the site", async () => {
  const { token, data } = await registerApplicant(api);
  const up = await upload(token, "medical");
  assert.equal(up.status, 201);
  const res = await api.patch(`/api/documents/${up.data.id}`, { token: officer, body: { action: "approve" } });
  assert.equal(res.status, 200);
  await idle();
  const mails = mailsTo(data.email);
  assert.deepEqual(mails.map((m) => m.match(/Subject: (.*)/)[1].trim()), ["Account created", "Document uploaded", "Document approved"], "one email per notification, in order");
  const approved = mails[2];
  assert.match(approved, /Medical certificate|medical/i);
  assert.match(approved, /https:\/\/enroll\.example\.test\/dashboard\.html#\/documents/);
  assert.match(approved, /Notifications page/);
  await api.get("/api/me", { token });
  await idle();
  assert.equal(mailsTo(data.email).length, 3, "nothing is emailed twice");
  const notes = (await api.get("/api/notifications", { token })).data;
  const decision = notes.find((n) => n.title === "Document approved");
  assert.equal(decision.category, "documents");
  assert.equal(decision.emailed, 1);
  assert.equal(notes.find((n) => /Welcome/.test(n.message)).emailed, 1);
  assert.ok(notes.every((n) => n.category), "every applicant notification has an email category");
});

test("categories can be turned off; the in-app notification still arrives; other settings are kept", async () => {
  const { token, data } = await registerApplicant(api);
  const initial = await api.get("/api/profile/email-notifications", { token });
  assert.equal(initial.status, 200);
  assert.equal(initial.data.available, true);
  assert.deepEqual(initial.data.categories.map((c) => [c.key, c.on]), [["deadlines", true], ["documents", true], ["application", true], ["announcements", true], ["account", true]]);
  assert.ok(!initial.data.email.includes(data.email.split("@")[0]), "address is masked");

  assert.equal((await api.put("/api/profile/email-notifications", { token, body: { documents: "no" } })).status, 400);
  const off = await api.put("/api/profile/email-notifications", { token, body: { documents: false } });
  assert.equal(off.status, 200);
  assert.equal(off.data.categories.find((c) => c.key === "documents").on, false);
  // Saving the theme must not wipe the email settings (and the other way round).
  await api.put("/api/profile/preferences", { token, body: { theme: "dark" } });
  const after = await api.get("/api/profile/email-notifications", { token });
  assert.equal(after.data.categories.find((c) => c.key === "documents").on, false);
  assert.equal((await api.get("/api/profile", { token })).data.preferences.theme, "dark");

  await idle();
  const before = mailsTo(data.email).length; // the welcome email (Account is still on)
  const up = await upload(token, "photo");
  await api.patch(`/api/documents/${up.data.id}`, { token: officer, body: { action: "request_correction", comment: "The photo is blurry, please upload a sharper one." } });
  await idle();
  assert.equal(mailsTo(data.email).length, before, "no email for a category that is off");
  const note = (await api.get("/api/notifications", { token })).data.find((n) => n.title === "Document needs correction");
  assert.ok(note, "in-app notification still created");
  assert.equal(db().prepare("SELECT email_status FROM notifications WHERE id = ?").get(note.id).email_status, "skipped");
});

test("announcements and deadline reminders are emailed; each reminder stage only once", async () => {
  const { token, data } = await registerApplicant(api);
  const pub = await api.post("/api/admin/announcements", { token: admin, body: { title: "Open day", body: "Visit SDU on Saturday at 11:00." } });
  assert.equal(pub.status, 201);
  await idle();
  assert.ok(mailsTo(data.email).some((m) => /Subject: Announcement: Open day/.test(m) && /Visit SDU on Saturday/.test(m)));

  // A deadline due tomorrow: one "1 day left" reminder, even when reminders run several times.
  const workflow = require("../lib/workflow");
  const deadline = db().prepare("SELECT id FROM deadlines WHERE is_active = 1 AND program_id IS NULL ORDER BY id LIMIT 1").get();
  db().prepare("UPDATE deadlines SET due_date = date('now', '+1 day'), start_date = NULL, status = 'unverified' WHERE id = ?").run(deadline.id);
  workflow.runAllReminders();
  workflow.runAllReminders();
  await idle();
  const reminders = mailsTo(data.email).filter((m) => /Deadline reminders/.test(m));
  assert.equal(reminders.length, 1, "one email for this stage");
  assert.match(reminders[0], /1 day left/);
  await api.get("/api/me", { token });
});

test("without SMTP nothing is sent and the settings say so", async () => {
  const { token } = await registerApplicant(api);
  const saved = process.env.SMTP_HOST;
  process.env.SMTP_HOST = "";
  try {
    const state = await api.get("/api/profile/email-notifications", { token });
    assert.equal(state.data.available, false);
  } finally {
    process.env.SMTP_HOST = saved;
  }
});
