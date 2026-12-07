// Applicant-facing API: dashboard, UNT results, faculty/program selection, submission,
// dormitory, notifications, FAQ and the admissions assistant.
const express = require("express");
const fs = require("fs");
const path = require("path");
const untExtract = require("../lib/unt-extract");
const db = require("../db");
const workflow = require("../lib/workflow");
const eligibility = require("../lib/eligibility");
const admissionsAI = require("../lib/admissions-ai");
const { SDU } = require("../lib/catalog");
const { requireAuth, optionalAuth, requireRole } = require("../middleware/auth");
const { createLimiter } = require("../lib/rateLimit");
const v = require("../lib/validators");

const router = express.Router();
const applicantOnly = [requireAuth, requireRole("applicant")];
const assistantLimiter = createLimiter({ windowMs: 60_000, limit: 30, message: "Too many questions. Please wait a minute." });
const faqLimiter = createLimiter({ windowMs: 60_000, limit: 60, message: "Too many requests. Please wait a minute." });
// One search module for the browser and the server (frontend/js/faq-search.js).
const FaqSearch = require("../../frontend/js/faq-search");

// Current UNT format: the total is a whole number from 0 to 140. Only the 2027 UNT cycle is accepted.
const UNT_MAX_TOTAL = 140;
const UNT_TEST_YEAR = 2027;
const UNT_PARTS = {
  history_kz_score: { label: "History of Kazakhstan", max: 20 },
  math_literacy_score: { label: "Mathematical literacy", max: 10 },
  reading_literacy_score: { label: "Reading literacy", max: 10 },
  profile1_score: { label: "Profile subject 1", max: 50 },
  profile2_score: { label: "Profile subject 2", max: 50 },
};

function sendWorkflowError(res, error) {
  if (error instanceof workflow.WorkflowError) return res.status(error.status).json({ error: error.message, ...error.extra });
  throw error;
}

function editableOr409(app, res) {
  // A submitted application stays editable until the decision; the change takes it back from review.
  if (workflow.isDecided(app)) {
    res.status(409).json({ error: "A decision has been made on your application, so it can no longer be changed. Contact the admissions office if something must change." });
    return false;
  }
  if (!db.getSettings().applications_open) {
    res.status(409).json({ error: "Applications are currently closed, so changes cannot be saved." });
    return false;
  }
  return true;
}

// ---------- Public ----------
// Faculty pictures uploaded on Admin -> Faculties (public: they appear on the applicant pages).
const facultyImages = require("../lib/faculty-images");
router.get("/faculty-images/:name", (req, res) => {
  const name = require("path").basename(String(req.params.name || ""));
  const full = facultyImages.filePath(name);
  if (!/^\d+-[0-9a-f-]+\.(jpg|png|webp)$/.test(name) || !require("fs").existsSync(full)) return res.status(404).json({ error: "Picture not found." });
  res.set("Content-Type", facultyImages.mimeOf(name));
  res.set("Cache-Control", "public, max-age=86400");
  res.sendFile(full);
});

router.get("/public/info", (req, res) => {
  const faculties = db.prepare("SELECT id, code, name, description FROM faculties WHERE is_active = 1 ORDER BY sort_order, name").all();
  const programs = workflow.programRows();
  const settings = db.getSettings();
  res.json({
    university: SDU,
    admission_year: settings.current_admission_year,
    applications_open: Boolean(settings.applications_open),
    contact_email: settings.contact_email,
    contact_phone: settings.contact_phone,
    submission_address: settings.submission_address,
    submission_hours: settings.submission_hours,
    // General admission dates for the landing page (program-specific ones stay inside the portal).
    deadlines: db
      .prepare(
        `SELECT id, title, start_date, due_date, kind, applicant_group FROM deadlines
         WHERE is_active = 1 AND admission_year = ? AND program_id IS NULL AND due_date IS NOT NULL ORDER BY due_date, sort_order LIMIT 8`
      )
      .all(settings.current_admission_year),
    faq_count: db.prepare("SELECT COUNT(*) c FROM faq WHERE is_published = 1").get().c,
    faculties: faculties.map((f) => ({ ...f, programs: programs.filter((p) => p.faculty_id === f.id).map((p) => ({ id: p.id, code: p.code, name: p.program_name, official_url: p.official_url || null })) })),
  });
});

const publishedFaq = () =>
  db.prepare("SELECT id, question, answer, category, sort_order, view_count, helpful_yes, helpful_no FROM faq WHERE is_published = 1 ORDER BY sort_order, id").all();

// Without q: every published entry in the admin's order. With q: ranked matches, each with the matched words
// (terms) for highlighting. ?category= narrows either list.
router.get("/faq", (req, res) => {
  const q = String(req.query.q || "").trim().slice(0, 200);
  const category = String(req.query.category || "").trim();
  let rows = publishedFaq();
  if (category) rows = rows.filter((r) => (r.category || "General") === category);
  if (!q) return res.json(rows);
  res.json(FaqSearch.search(rows, q).map((hit) => ({ ...hit.entry, score: hit.score, terms: hit.terms })));
});

// Counts that help the admissions office see which answers are read and useful.
router.post("/faq/:id/view", faqLimiter, (req, res) => {
  const info = db.prepare("UPDATE faq SET view_count = view_count + 1 WHERE id = ? AND is_published = 1").run(v.toInt(req.params.id));
  if (!info.changes) return res.status(404).json({ error: "FAQ entry not found." });
  res.json({ ok: true });
});

router.post("/faq/:id/vote", faqLimiter, (req, res) => {
  if (typeof req.body?.helpful !== "boolean") return res.status(400).json({ error: "Send helpful: true or false." });
  if (req.body.previous !== undefined && typeof req.body.previous !== "boolean") return res.status(400).json({ error: "previous must be true or false." });
  const id = v.toInt(req.params.id);
  const column = req.body.helpful ? "helpful_yes" : "helpful_no";
  const info = db.prepare(`UPDATE faq SET ${column} = ${column} + 1 WHERE id = ? AND is_published = 1`).run(id);
  if (!info.changes) return res.status(404).json({ error: "FAQ entry not found." });
  // A changed vote ("Change" under the answer) takes the earlier one back, so each reader counts once.
  if (typeof req.body.previous === "boolean" && req.body.previous !== req.body.helpful) {
    const old = req.body.previous ? "helpful_yes" : "helpful_no";
    db.prepare(`UPDATE faq SET ${old} = MAX(${old} - 1, 0) WHERE id = ?`).run(id);
  }
  res.json({ ok: true });
});

// A search that found nothing (sent by the page after the applicant stops typing), so the admissions office
// can see which questions the FAQ is missing. Only the search words are stored, nothing about who searched.
router.post("/faq/missed", faqLimiter, (req, res) => {
  const query = v.cleanText(req.body?.query, 120);
  if (!query || query.length < 3) return res.status(400).json({ error: "Search text is too short." });
  db.prepare("INSERT INTO faq_searches (query, result_count) VALUES (?, 0)").run(query.toLowerCase());
  db.prepare("DELETE FROM faq_searches WHERE created_at < datetime('now', '-90 days')").run();
  res.status(201).json({ ok: true });
});

// ---------- Admissions assistant ----------
// Questions about the applicant's own data ("my score", "am I grant or paid", "what is my name") are recognised by
// these rules first, in English, Russian and Kazakh; the model is asked only when the rules are not sure.
const SELF = /(\b(my|mine|me|i'm|am i|have i|should i|what do i)\b|(?<![\p{L}])(мой|моя|моё|мое|мои|моего|моей|моих|мне|меня|у меня|я|менің|маған|мені|мен)(?![\p{L}]))/u;
const PERSONAL_RULES = [
  ["profile", /(\bname\b|\bsurname\b|full name|who am i|(?<![\p{L}])(имя|фамили|отчеств|зовут|кто я|есім|аты|тегі))/u],
  ["originals", /(original|оригинал|түпнұсқа)/u],
  ["deadline", /(deadline|due date|дедлайн|срок|мерзім|до какого)/u],
  ["eligibility", /(grant|paid|eligib|chance|scholarship|грант|платн|бюджет|шанс|проход|стипенди|ақылы|мүмкіндік)/u],
  ["unt", /(\bunt\b|\bent\b|score|points|result|(?<![\p{L}])(ент|ұбт|балл|баллы|ұпай|результат|нәтиже))/u],
  ["program", /(program|programme|major|faculty|speciality|specialty|программ|специальн|факультет|направлени|мамандық|бағдарлама)/u],
  ["documents", /(document|docs|file|upload|документ|справк|файл|загруз|құжат)(?=.*(missing|need|left|still|status|approved|не хват|нужн|остал|статус|одобр|жетісп|қажет|керек))|(missing|need|left|still|не хват|нужн|остал|жетісп|қажет|керек).*(document|docs|file|документ|справк|файл|құжат)/u],
  ["next", /(next|what should i do|what to do|дальше|что делать|что мне делать|келесі|не істеу)/u],
  ["status", /(status|stage|progress|application|статус|этап|заявк|күй|мәртебе|өтініш)/u],
];
function personalTopic(question) {
  const q = question.toLowerCase().replace(/ё/g, "е");
  if (!SELF.test(q)) return null;
  for (const [topic, re] of PERSONAL_RULES) if (re.test(q)) return topic;
  return null;
}

// Questions that have nothing to do with SDU admission (code, homework, weather, jokes...). The assistant
// declines them instead of letting the model answer. A question that also names an admission word goes through.
const OFFTOPIC_RULE = /(\b(code|coding|programming|python|java|javascript|c\+\+|c#|html|sql|algorithms?|bubble ?sort|merge ?sort|quick ?sort|sorting|recursion|leetcode|function|array|weather|forecast|temperature|jokes?|recipes?|poem|essay|homework|translate|movies?|football|bitcoin|crypto|stocks?|chatgpt|equation|integral|derivative)\b|\d+\s*[-+*\/^]\s*\d+|(?<![\p{L}])(код|кодинг|программирован|алгоритм|сортировк|функци|погод|анекдот|шутк|рецепт|стих|сочинени|домашк|домашн|перевед|переведи|фильм|футбол|уравнен|интеграл|ауа райы|әзіл|өлең|бағдарламала))/iu;
const ADMISSION_WORD = /(\b(sdu|admission|admissions|enrol|enroll|enrollment|apply|application|documents?|unt|grant|paid|faculty|faculties|dorm|dormitory|deadlines?|certificate|originals?|portal|university|major|specialty|study|studying|course|courses|curriculum|engineering|informatics|science|sciences|faculty)\b|(?<![\p{L}])(ент|ұбт|сду)(?![\p{L}])|поступ|документ|грант|общежит|факультет|дедлайн|заявк|университет|абитуриент|құжат|жатақхана|түсу|өтініш|университет)/iu;
const offTopic = (question) => OFFTOPIC_RULE.test(question) && !ADMISSION_WORD.test(question);

function offTopicAnswer(question) {
  const ru = /[а-яё]/i.test(question);
  const kz = /[әғқңөұүһі]/i.test(question);
  const answer = kz
    ? "Мен тек SDU-ға түсу бойынша көмектесемін: өтініш, құжаттар, ҰБТ нәтижелері, бағдарламалар, мерзімдер және жатақхана. Осы тақырыптар бойынша сұрақ қойыңыз."
    : ru
      ? "Я помогаю только с поступлением в SDU: заявка, документы, результаты ЕНТ, программы, сроки и общежитие. Задайте вопрос по одной из этих тем."
      : "I can only help with admission to SDU: your application, documents, UNT results, programs, deadlines and the dormitory. Please ask about one of these topics.";
  return { answer, source: "offtopic", source_label: "" };
}

function fallbackTopic(question) {
  const q = question.toLowerCase();
  if (/(original|where.*submit|submission address|оригинал|қайда.*тапсыр)/.test(q)) return "originals";
  if (/(deadline|дедлайн|срок|мерзім)/.test(q)) return "deadline";
  if (/(grant|eligib|paid study|грант|ақылы)/.test(q)) return "eligibility";
  if (/(\bunt\b|(?<![\p{L}\p{N}])ент(?![\p{L}\p{N}])|ұбт)/u.test(q)) return "unt";
  if (/(document|upload|файл|документ|справк|құжат)/.test(q) && /(need|missing|left|still|which|what|мо[ий]|каки|нуж|не хват|жетісп|қажет|керек)/.test(q)) return "documents";
  if (/(what.*next|next step|what should i do|что.*дальше|келесі қадам)/.test(q)) return "next";
  if (/(\bmy\b|заявк|өтініш)/.test(q) && /(status|stage|progress|статус|этап|күй|мәртебе)/.test(q)) return "status";
  return "faq";
}

const outlookLine = (o) => {
  if (!o || o.kind === "unknown") return "";
  const nums = [Number.isInteger(o.grant_min_score) ? `grant from ${o.grant_min_score}` : "", Number.isInteger(o.paid_min_score) ? `paid from ${o.paid_min_score}` : ""].filter(Boolean).join(", ");
  return `${o.label}${nums ? ` (${nums}${o.year ? `, ${o.year} thresholds` : ", latest published thresholds"})` : ""}`;
};

function personalAnswer(topic, view) {
  const reply = (answer, href, label) => ({ answer, link: { href, label } });
  const unt = view.unt;
  const untDone = Boolean(unt && unt.complete);
  if (topic === "profile") {
    const name = view.applicant.display_name;
    return reply(`Your name in your profile is ${name}. Your application number is ${view.application.number}.`, "#/overview", "Open Overview");
  }
  if (topic === "documents") {
    const missing = view.documents.filter((d) => d.is_required && d.status === "missing").map((d) => d.name);
    const fix = view.documents.filter((d) => d.action_needed && d.status !== "missing").map((d) => d.name);
    const answer = [
      missing.length ? `You still need to upload: ${missing.join(", ")}.` : "",
      fix.length ? `These need correction: ${fix.join(", ")}. See the officer’s comments on the Documents page.` : "",
    ].filter(Boolean).join(" ");
    const s = view.document_summary;
    return reply(answer || `All your required documents are uploaded (${s.uploadedCount} of ${s.requiredCount}, ${s.approvedCount} approved). You can follow their review on the Documents page.`, "#/documents", "Open Documents");
  }
  if (topic === "originals") {
    const s = view.settings;
    return reply(s.submission_address ? `Original documents: ${s.submission_address}${s.submission_hours ? ` (${s.submission_hours})` : ""}.` : "The admissions office has not published the submission address yet.", "#/faculty", "Open Faculty & program");
  }
  if (topic === "status" || topic === "next") {
    const task = view.tasks[0];
    const status = `Your application ${view.application.number} has the status ${view.application.status_label}.`;
    const next = task ? ` Next: ${task.text.replace(/\.$/, "")}.` : " There is no action listed for you right now.";
    return reply(status + next, topic === "next" && task ? task.link : "#/faculty", topic === "next" && task ? "Open next step" : "Open Faculty & program");
  }
  if (topic === "unt") {
    const answer = untDone
      ? `Your UNT score is ${unt.total_score} out of ${UNT_MAX_TOTAL}${unt.subject1_name ? `, profile subjects ${unt.subject1_name} + ${unt.subject2_name}` : ""}. Verification by the admissions office: ${unt.status_label}.`
      : "Your UNT results are not complete yet. Open UNT results and enter your total score and both profile subjects.";
    return reply(answer, "#/unt", "Open UNT results");
  }
  if (topic === "program") {
    if (!view.program) return reply(untDone ? "You have not chosen a program yet. Open Faculty & program, choose a faculty and then a program; each card shows whether your score fits a grant or a paid place." : "You have not chosen a program yet. Enter your UNT results first, then choose a faculty and program.", untDone ? "#/faculty" : "#/unt", untDone ? "Open Faculty & program" : "Open UNT results");
    const o = outlookLine(view.assessment.outlook);
    return reply(`Your program is ${view.program.code} ${view.program.name} (${view.faculty ? view.faculty.name : view.program.faculty_name}).${o ? ` Preliminary assessment: ${o}.` : ""}`, "#/faculty", "Open Faculty & program");
  }
  if (topic === "eligibility") {
    if (!untDone) return reply("I can tell you once your UNT results are entered. Open UNT results and enter your total score and profile subjects; then each program shows Grant or Paid for your score.", "#/unt", "Open UNT results");
    if (!view.program) {
      const app = workflow.getApplicationForUser(view.applicant.id);
      const ok = workflow.programsForApplicant(app).filter((p) => p.available && p.outlook);
      const grant = ok.filter((p) => p.outlook.kind === "grant").length;
      const paid = ok.filter((p) => p.outlook.kind === "paid").length;
      return reply(`With ${unt.total_score} points (${unt.subject1_name} + ${unt.subject2_name}) ${ok.length} programs accept your subjects: ${grant} at grant level and ${paid} at paid level by the published thresholds. Choose a program on Faculty & program to see your exact assessment.`, "#/faculty", "Open Faculty & program");
    }
    const o = view.assessment.outlook;
    const line = outlookLine(o);
    const answer = line
      ? `For ${view.program.code} ${view.program.name} with ${unt.total_score} points your preliminary assessment is ${line}.`
      : `For ${view.program.code} ${view.program.name} the thresholds are not published yet, so Grant or Paid cannot be shown. ${view.assessment.summary || ""}`;
    return reply(`${answer} ${eligibility.DISCLAIMER}`.trim(), "#/faculty", "Open Faculty & program");
  }
  if (topic === "deadline") {
    const next = view.deadlines.find((d) => d.official && d.days_left !== null && d.days_left >= 0 && !d.task_done);
    return reply(next ? `Your next confirmed deadline is ${next.title} on ${next.due_date} (${next.days_left} days left).` : "There are no confirmed upcoming deadlines for your outstanding tasks.", "#/deadlines", "Open Deadlines");
  }
}

// A short summary of the applicant for the local model, so it can answer questions about "me" naturally.
// Never includes the IIN, email or phone.
function applicantFacts(view) {
  const unt = view.unt;
  const s = view.document_summary;
  return [
    `Name: ${view.applicant.display_name}. Application ${view.application.number}, status: ${view.application.status_label}.`,
    unt && unt.complete ? `UNT: ${unt.total_score} of ${UNT_MAX_TOTAL}, subjects ${unt.subject1_name} + ${unt.subject2_name}, verification: ${unt.status_label}.` : "UNT results: not entered yet.",
    view.program ? `Program: ${view.program.code} ${view.program.name}, faculty: ${view.faculty ? view.faculty.name : view.program.faculty_name}.` : "Program: not chosen yet.",
    view.program && outlookLine(view.assessment.outlook) ? `Preliminary assessment: ${outlookLine(view.assessment.outlook)}.` : "",
    `Documents: ${s.uploadedCount} of ${s.requiredCount} required uploaded, ${s.approvedCount} approved${s.needsCorrection ? `, ${s.needsCorrection} need correction` : ""}.`,
    view.tasks[0] ? `Next step: ${view.tasks[0].text}` : "",
  ].filter(Boolean).join("\n");
}

// Earlier turns sent by the page so follow-up questions make sense (only the text, at most 4 turns).
function cleanHistory(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(-4)
    .filter((h) => h && typeof h.q === "string" && typeof h.a === "string")
    .map((h) => ({ q: h.q.slice(0, 500), a: h.a.slice(0, 800) }));
}

router.post("/assistant/ask", assistantLimiter, optionalAuth, async (req, res, next) => {
  const question = typeof req.body?.question === "string" ? req.body.question.trim() : "";
  if (!question) return res.status(400).json({ error: "Please type a question." });
  if (question.length > 500) return res.status(400).json({ error: "Question is too long (500 characters max)." });

  try {
    if (offTopic(question)) return res.json({ ...offTopicAnswer(question), mode: "rule" });
    let mode = "fallback";
    const faq = publishedFaq();
    const history = cleanHistory(req.body?.history);
    let picks = [];
    const applicant = req.user?.role === "applicant";
    if (applicant) {
      const ruled = personalTopic(question);
      const classified = await admissionsAI.classify(question, faq);
      if (classified) {
        mode = "model";
        picks = classified.picks;
      }
      const topic = ruled || classified?.topic || fallbackTopic(question);
      if (topic === "offtopic") return res.json({ ...offTopicAnswer(question), mode });
      if (topic !== "faq") {
        const view = workflow.applicantView(req.user.id);
        const answer = personalAnswer(topic, view);
        // The local model rephrases the answer in the language of the question; the data answer is the fallback.
        const written = mode === "model" && admissionsAI.isLocal()
          ? await admissionsAI.compose(question, [{ question: "The applicant's data", answer: applicantFacts(view) }, { question: "Answer to use", answer: answer.answer }], history, { personal: true })
          : null;
        if (written === admissionsAI.OFFTOPIC && !ruled) return res.json({ ...offTopicAnswer(question), mode });
        return res.json({ ...answer, answer: typeof written === "string" ? written : answer.answer, source: "your_application", source_label: "From your application", mode });
      }
    }

    // The FAQ entries that fit: the word search first, then the ones the model picked (it also understands
    // questions in Russian or Kazakh that share no words with the English FAQ).
    // Weak word matches (a single common word such as "what" or "today") are not an answer.
    const searched = FaqSearch.search(faq, question, { limit: 3 }).filter((h) => h.score >= 1.2).map((h) => h.entry);
    const picked = picks.map((n) => faq[n - 1]).filter(Boolean);
    const candidates = [...new Map([...searched, ...picked].map((f) => [f.id, f])).values()].slice(0, 4);
    const best = searched[0] || picked[0];
    if (best) {
      const composed = applicant && mode === "model" ? await admissionsAI.compose(question, candidates, history) : null;
      if (composed === admissionsAI.OFFTOPIC) return res.json({ ...offTopicAnswer(question), mode });
      if (composed) {
        return res.json({ answer: composed, source: "faq", source_label: "", matched_question: best.question, faq_id: best.id, related: candidates.map((f) => f.id), mode });
      }
      return res.json({ answer: best.answer, source: "faq", source_label: "", matched_question: best.question, faq_id: best.id, mode });
    }
    res.json({
      answer: "I couldn't find a confirmed answer to this. Please contact the SDU admissions office: their details are at the bottom of the Help & FAQ page.",
      source: "none",
      source_label: "",
      mode,
    });
  } catch (error) {
    next(error);
  }
});

// ---------- Settings (signed-in users) ----------
router.get("/settings", requireAuth, (req, res) => {
  const s = db.getSettings();
  res.json({
    submission_address: s.submission_address,
    submission_hours: s.submission_hours,
    dorm_enabled: Boolean(s.dorm_enabled),
    dorm_total_spots: s.dorm_total_spots,
    dorm_taken_spots: s.dorm_taken_spots,
    current_admission_year: s.current_admission_year,
    applications_open: Boolean(s.applications_open),
    max_upload_mb: s.max_upload_mb,
  });
});

// ---------- Applicant dashboard ----------
router.get("/me", ...applicantOnly, (req, res) => {
  res.set("Cache-Control", "no-store");
  res.json(workflow.applicantView(req.user.id));
});

// Personal checklist: the applicant ticks a deadline as done. Saved in the database, per user.
router.put("/me/deadlines/:id/done", ...applicantOnly, (req, res) => {
  const id = v.toInt(req.params.id);
  if (typeof req.body?.done !== "boolean") return res.status(400).json({ error: "Send done: true or false." });
  const app = workflow.getApplicationForUser(req.user.id);
  if (!Number.isInteger(id) || !workflow.markDeadline(app, id, req.body.done)) return res.status(404).json({ error: "Deadline not found." });
  res.json({ ok: true, deadlines: workflow.applicantView(req.user.id).deadlines });
});

router.get("/me/history", ...applicantOnly, (req, res) => {
  const app = workflow.getApplicationForUser(req.user.id);
  res.json(workflow.statusHistory(app.id));
});

// ---------- UNT ----------
router.get("/me/unt-options", ...applicantOnly, (req, res) => {
  const subjects = db.prepare("SELECT id, code, name FROM unt_subjects WHERE is_active = 1 ORDER BY name").all();
  res.json({ subjects, combinations: workflow.combinationRows(), parts: UNT_PARTS, max_total: UNT_MAX_TOTAL, test_year: UNT_TEST_YEAR });
});

// Reads the uploaded UNT certificate and returns the values for the UNT form (nothing is saved here:
// the applicant checks them and presses Save). PDF from the testing center: read directly; photo or scan:
// the vision model in Ollama on this computer (lib/unt-extract.js).
router.post("/me/unt/from-certificate", ...applicantOnly, async (req, res) => {
  const app = workflow.getApplicationForUser(req.user.id);
  const doc = db
    .prepare(
      `SELECT d.file_path, d.mime_type FROM documents d JOIN document_requirements r ON r.id = d.requirement_id
       WHERE d.application_id = ? AND r.code = 'unt_certificate' AND d.is_current = 1 AND d.file_path IS NOT NULL ORDER BY d.id DESC LIMIT 1`
    )
    .get(app.id);
  if (!doc) return res.status(404).json({ error: "Upload your UNT certificate on the Documents page first.", code: "NO_CERTIFICATE" });
  const uploadDir = process.env.UPLOAD_DIR ? path.resolve(__dirname, "..", process.env.UPLOAD_DIR) : path.join(__dirname, "..", "data", "uploads");
  const full = path.join(uploadDir, path.basename(doc.file_path));
  if (!fs.existsSync(full)) return res.status(404).json({ error: "The certificate file could not be found. Upload it again.", code: "NO_CERTIFICATE" });
  const isPdf = doc.mime_type === "application/pdf";
  const ollama = require("../lib/ollama");
  const ai = (await ollama.status()).ready;
  if (!isPdf && !ai) return res.status(503).json({ error: "Reading certificates is not available right now. Enter your results by hand.", code: "AI_OFF" });
  try {
    const result = await untExtract.extract({
      buffer: fs.readFileSync(full),
      mime: doc.mime_type,
      subjects: db.prepare("SELECT id, code, name FROM unt_subjects WHERE is_active = 1").all(),
      combinations: workflow.combinationRows(),
      maxTotal: UNT_MAX_TOTAL,
    });
    if (!result.ok) return res.status(422).json({ error: result.error, code: "NOT_READ" });
    if (result.test_year && Number(result.test_year) !== Number(UNT_TEST_YEAR)) result.warnings.push(`The certificate is from ${result.test_year}; only ${UNT_TEST_YEAR} results are accepted.`);
    db.audit(req, "unt_read_from_certificate", "application", app.id, { source: result.source, consistent: result.consistent });
    res.json(result);
  } catch (error) {
    console.error(`[unt-extract] ${error.message}`);
    ollama.resetStatus();
    res.status(503).json({ error: "The certificate could not be read right now. Enter your results by hand.", code: "AI_ERROR" });
  }
});

router.put("/me/unt", ...applicantOnly, (req, res) => {
  const app = workflow.getApplicationForUser(req.user.id);
  if (!editableOr409(app, res)) return;
  const settings = db.getSettings();
  const body = req.body || {};
  const errors = {};

  if (settings.require_documents_before_unt) {
    const summary = workflow.documentSummary(workflow.documentChecklist(app));
    if (summary.missing > 0) {
      return res.status(400).json({ error: `Upload all required documents before entering UNT results (${summary.missing} missing).`, code: "DOCUMENTS_FIRST" });
    }
  }

  // Strict: a whole number written with digits only. "12.5", "1e2", "-3", " 99x" are all rejected, never clamped.
  const rawTotal = body.total_score;
  const totalText = rawTotal === null || rawTotal === undefined ? "" : String(rawTotal).trim();
  const total = /^\d{1,3}$/.test(totalText) ? Number(totalText) : totalText === "" ? null : NaN;
  if (total === null) errors.total_score = "Total UNT score is required";
  else if (Number.isNaN(total)) errors.total_score = `Enter the total UNT score as a whole number from 0 to ${UNT_MAX_TOTAL}`;
  else if (total > UNT_MAX_TOTAL) errors.total_score = `Total UNT score cannot be higher than ${UNT_MAX_TOTAL}`;

  const s1 = v.toInt(body.subject1_id);
  const s2 = v.toInt(body.subject2_id);
  const subject = (id) => (Number.isInteger(id) ? db.prepare("SELECT * FROM unt_subjects WHERE id = ? AND is_active = 1").get(id) : null);
  if (!subject(s1)) errors.subject1_id = "Choose profile subject 1";
  if (!subject(s2)) errors.subject2_id = "Choose profile subject 2";
  let combination = null;
  if (!errors.subject1_id && !errors.subject2_id) {
    if (s1 === s2) errors.subject2_id = "Profile subject 2 must be different from profile subject 1";
    else {
      combination = db.prepare("SELECT * FROM subject_combinations WHERE subject1_id = ? AND subject2_id = ? AND is_active = 1").get(s1, s2);
      if (!combination) errors.subject2_id = "This profile-subject combination is not in the list of accepted UNT combinations";
    }
  }

  const parts = {};
  for (const [key, meta] of Object.entries(UNT_PARTS)) {
    const value = v.toInt(body[key]);
    if (value === null) parts[key] = null;
    else if (Number.isNaN(value) || value < 0 || value > meta.max) errors[key] = `${meta.label} must be from 0 to ${meta.max}`;
    else parts[key] = value;
  }
  const filled = Object.values(parts).filter((x) => Number.isInteger(x));
  if (!errors.total_score && filled.length === Object.keys(UNT_PARTS).length && filled.reduce((a, b) => a + b, 0) !== total) {
    errors.total_score = `The subject scores add up to ${filled.reduce((a, b) => a + b, 0)}, which does not match the total of ${total}`;
  }
  // Certificate number: exactly 9 digits, kept as text so leading zeros survive.
  const certificate = String(body.certificate_number ?? "").trim();
  if (certificate && !/^\d{9}$/.test(certificate)) errors.certificate_number = "The certificate number must be exactly 9 digits (no letters, spaces or punctuation)";
  // Only the current UNT cycle is accepted. The year is fixed on the form; the server enforces it.
  const testYear = UNT_TEST_YEAR;
  if (body.test_year !== undefined && body.test_year !== null && body.test_year !== "" && String(body.test_year).trim() !== String(UNT_TEST_YEAR)) {
    errors.test_year = `Only ${UNT_TEST_YEAR} UNT results are accepted`;
  }
  if (Object.keys(errors).length) return res.status(400).json({ error: "Please fix the highlighted fields.", errors });

  const before = workflow.untResult(app.id);
  const unchanged =
    before &&
    before.total_score === total && before.subject1_id === s1 && before.subject2_id === s2 && before.combination_id === combination.id &&
    (before.certificate_number || null) === (certificate || null) && before.test_year === testYear &&
    Object.keys(parts).every((k) => before[k] === parts[k]);
  // Saving the same results again while under review changes nothing, so the application stays in review.
  if (unchanged && workflow.isUnderReview(app)) return res.json({ ok: true, unchanged: true, program_cleared: false, view: workflow.applicantView(req.user.id) });

  let programCleared = false;
  let choiceReset = false;
  db.transaction(() => {
    db.prepare(
      `INSERT INTO unt_results (application_id, total_score, subject1_id, subject2_id, combination_id, history_kz_score, math_literacy_score,
         reading_literacy_score, profile1_score, profile2_score, certificate_number, test_year, status, updated_at)
       VALUES (@app, @total, @s1, @s2, @combo, @history_kz_score, @math_literacy_score, @reading_literacy_score, @profile1_score, @profile2_score, @cert, @year, 'submitted', datetime('now'))
       ON CONFLICT(application_id) DO UPDATE SET total_score = excluded.total_score, subject1_id = excluded.subject1_id, subject2_id = excluded.subject2_id,
         combination_id = excluded.combination_id, history_kz_score = excluded.history_kz_score, math_literacy_score = excluded.math_literacy_score,
         reading_literacy_score = excluded.reading_literacy_score, profile1_score = excluded.profile1_score, profile2_score = excluded.profile2_score,
         certificate_number = excluded.certificate_number, test_year = excluded.test_year, status = 'submitted', reviewer_comment = NULL,
         reviewed_by = NULL, reviewed_at = NULL, legacy_import = 0, updated_at = datetime('now')`
    ).run({ app: app.id, total, s1, s2, combo: combination.id, ...parts, cert: certificate || null, year: testYear });
    db.prepare("UPDATE applications SET ent_score = ? WHERE id = ?").run(total, app.id);
    // New profile subjects mean a different set of programs: the faculty and program choice starts over.
    const subjectsChanged = before && before.combination_id !== combination.id;
    if (subjectsChanged && (app.faculty_id || app.program_id)) {
      const program = app.program_id ? workflow.programById(app.program_id) : null;
      db.prepare("UPDATE applications SET faculty_id = NULL, program_id = NULL, program_selected_at = NULL, updated_at = datetime('now') WHERE id = ?").run(app.id);
      programCleared = true;
      choiceReset = true;
      db.notify(
        req.user.id,
        program
          ? `You changed your profile subjects, so your choice of "${program.program_name}" was cleared. Choose a faculty and program that accept your new subjects.`
          : "You changed your profile subjects, so your faculty choice was cleared. Choose a faculty and program that accept your new subjects.",
        { type: "action", title: "Choose your faculty and program again", link: "/dashboard.html#/faculty", category: "application" }
      );
    } else if (app.program_id) {
      const program = workflow.programById(app.program_id);
      if (program && !program.combination_ids.includes(combination.id)) {
        db.prepare("UPDATE applications SET program_id = NULL, program_selected_at = NULL WHERE id = ?").run(app.id);
        programCleared = true;
        db.notify(req.user.id, `Your new subject combination is not accepted for "${program.program_name}", so that program choice was cleared. Please choose a compatible program.`, {
          type: "action",
          title: "Program selection needs action",
          link: "/dashboard.html#/faculty",
          category: "application",
        });
      }
    }
  })();
  db.notify(req.user.id, `UNT results saved: ${total} points. They will be checked by the admissions office.`, { type: "info", title: "UNT results saved", link: "/dashboard.html#/unt", category: "application" });
  const reopened = workflow.reopenForChange(app.id, req.user, "UNT results");
  workflow.sync(app.id, req.user);
  res.json({ ok: true, program_cleared: programCleared, choice_reset: choiceReset, reopened, view: workflow.applicantView(req.user.id) });
});

// ---------- Eligibility calculator ----------
// "What if" check for any program and score. Uses the same rules as the applicant's own assessment
// and saves nothing.
router.get("/eligibility/check", requireAuth, (req, res) => {
  const program = workflow.programById(v.toInt(req.query.program_id));
  if (!program || !program.is_active) return res.status(404).json({ error: "Program not found." });
  const raw = String(req.query.score ?? "").trim();
  if (!/^\d{1,3}$/.test(raw) || Number(raw) > UNT_MAX_TOTAL) {
    return res.status(400).json({ error: `Enter a whole UNT score from 0 to ${UNT_MAX_TOTAL}.`, errors: { score: `Enter a whole number from 0 to ${UNT_MAX_TOTAL}` } });
  }
  let combinationId = v.toInt(req.query.combination_id);
  if (combinationId === null && req.user.role === "applicant") {
    const app = workflow.getApplicationForUser(req.user.id);
    combinationId = workflow.untResult(app.id)?.combination_id ?? null;
  }
  const unt = { total_score: Number(raw), combination_id: Number.isInteger(combinationId) ? combinationId : null };
  const result = eligibility.evaluateProgram(program, program.rule, unt, { history: program.history });
  res.json({
    program: workflow.publicProgram(program),
    score: unt.total_score,
    combination_id: unt.combination_id,
    ...result,
    summary: eligibility.summaryFor(result, program.rule),
    grant_notice: eligibility.GRANT_NOTICE,
    disclaimer: eligibility.DISCLAIMER,
  });
});

// ---------- Faculties & programs ----------
router.get("/faculties", requireAuth, (req, res) => {
  const faculties = db.prepare("SELECT id, code, name, description, image FROM faculties WHERE is_active = 1 ORDER BY sort_order, name").all();
  let programs;
  if (req.user.role === "applicant") programs = workflow.programsForApplicant(workflow.getApplicationForUser(req.user.id));
  else programs = workflow.programRows().map(workflow.publicProgram);
  res.json(
    faculties.map((f) => {
      const own = programs.filter((p) => p.faculty_id === f.id);
      return { ...f, program_count: own.length, available_count: own.filter((p) => p.available).length, programs: own.map((p) => ({ id: p.id, code: p.code, name: p.name, available: p.available })) };
    })
  );
});

router.put("/me/faculty", ...applicantOnly, (req, res) => {
  const app = workflow.getApplicationForUser(req.user.id);
  if (!editableOr409(app, res)) return;
  if (!workflow.untComplete(workflow.untResult(app.id))) return res.status(400).json({ error: "Enter your UNT results before choosing a faculty.", code: "UNT_FIRST" });
  const faculty = db.prepare("SELECT * FROM faculties WHERE id = ? AND is_active = 1").get(v.toInt(req.body?.faculty_id));
  if (!faculty) return res.status(400).json({ error: "Choose one of the SDU faculties.", errors: { faculty_id: "Choose a faculty" } });
  if (app.faculty_id === faculty.id) return res.json({ ok: true, faculty, program_cleared: false, reopened: false, view: workflow.applicantView(req.user.id) });
  let programCleared = false;
  db.transaction(() => {
    db.prepare("UPDATE applications SET faculty_id = ?, updated_at = datetime('now') WHERE id = ?").run(faculty.id, app.id);
    if (app.program_id) {
      const program = db.prepare("SELECT faculty_id FROM programs WHERE id = ?").get(app.program_id);
      if (program && program.faculty_id !== faculty.id) {
        db.prepare("UPDATE applications SET program_id = NULL, program_selected_at = NULL WHERE id = ?").run(app.id);
        programCleared = true;
      }
    }
  })();
  const reopened = workflow.reopenForChange(app.id, req.user, "faculty");
  workflow.sync(app.id, req.user);
  res.json({ ok: true, faculty, program_cleared: programCleared, reopened, view: workflow.applicantView(req.user.id) });
});

router.get("/programs", ...applicantOnly, (req, res) => {
  const app = workflow.getApplicationForUser(req.user.id);
  let rows = workflow.programsForApplicant(app);
  const facultyId = v.toInt(req.query.faculty_id);
  if (Number.isInteger(facultyId)) rows = rows.filter((p) => p.faculty_id === facultyId);
  const q = String(req.query.q || "").trim().toLowerCase();
  if (q) rows = rows.filter((p) => `${p.code} ${p.name} ${p.faculty_name}`.toLowerCase().includes(q));
  if (req.query.show !== "all") rows = rows.filter((p) => p.available);
  const sort = String(req.query.sort || "code");
  const sorters = {
    code: (a, b) => String(a.code).localeCompare(String(b.code)),
    name: (a, b) => a.name.localeCompare(b.name),
    min_score: (a, b) => (a.rule?.paid_min_score ?? a.latest_published?.paid_min_score ?? 999) - (b.rule?.paid_min_score ?? b.latest_published?.paid_min_score ?? 999),
  };
  rows.sort(sorters[sort] || sorters.code);
  res.json(rows);
});

router.get("/programs/:id", ...applicantOnly, (req, res) => {
  const app = workflow.getApplicationForUser(req.user.id);
  const program = workflow.programsForApplicant(app).find((p) => p.id === v.toInt(req.params.id));
  if (!program) return res.status(404).json({ error: "Program not found." });
  res.json(program);
});

router.put("/me/program", ...applicantOnly, (req, res) => {
  const app = workflow.getApplicationForUser(req.user.id);
  if (!editableOr409(app, res)) return;
  const programId = v.toInt(req.body?.program_id);
  const program = workflow.programsForApplicant(app).find((p) => p.id === programId);
  if (!program) return res.status(404).json({ error: "This program is not available in SDU Smart Enrollment." });
  if (!workflow.untComplete(workflow.untResult(app.id))) return res.status(400).json({ error: "Enter your UNT results before choosing a program.", code: "UNT_FIRST" });
  if (!program.available) {
    return res.status(400).json({ error: "You cannot choose this program under the configured rules.", reasons: program.unavailable_reasons, code: "PROGRAM_UNAVAILABLE" });
  }
  if (app.program_id === program.id) return res.json({ ok: true, program, reopened: false, view: workflow.applicantView(req.user.id) });
  db.prepare("UPDATE applications SET program_id = ?, faculty_id = ?, program_selected_at = datetime('now'), updated_at = datetime('now') WHERE id = ?").run(program.id, program.faculty_id, app.id);
  if (app.program_id !== program.id) {
    db.notify(req.user.id, `Program selected: ${program.code} ${program.name} (${program.faculty_name}). Review your preliminary assessment and submit your application when ready.`, {
      type: "success",
      title: "Program selected",
      link: "/dashboard.html#/faculty",
      category: "application",
    });
  }
  const reopened = workflow.reopenForChange(app.id, req.user, "program");
  workflow.sync(app.id, req.user);
  res.json({ ok: true, program, reopened, view: workflow.applicantView(req.user.id) });
});

router.delete("/me/program", ...applicantOnly, (req, res) => {
  const app = workflow.getApplicationForUser(req.user.id);
  if (!editableOr409(app, res)) return;
  if (!app.program_id) return res.json({ ok: true, reopened: false });
  db.prepare("UPDATE applications SET program_id = NULL, program_selected_at = NULL, updated_at = datetime('now') WHERE id = ?").run(app.id);
  const reopened = workflow.reopenForChange(app.id, req.user, "program");
  workflow.sync(app.id, req.user);
  res.json({ ok: true, reopened });
});

router.post("/me/submit", ...applicantOnly, (req, res) => {
  const app = workflow.getApplicationForUser(req.user.id);
  try {
    workflow.transition(app.id, "eligibility_review", req.user, { comment: "Submitted by the applicant" });
    res.json({ ok: true, view: workflow.applicantView(req.user.id) });
  } catch (error) {
    sendWorkflowError(res, error);
  }
});

// ---------- Dormitory (optional) ----------
router.post("/me/dorm", ...applicantOnly, (req, res) => {
  const settings = db.getSettings();
  if (!settings.dorm_enabled) return res.status(400).json({ error: "Dormitory applications are not open." });
  const app = workflow.getApplicationForUser(req.user.id);
  if (!app.program_id) return res.status(400).json({ error: "Choose your program before applying for a dormitory place." });
  if (["submitted", "approved"].includes(app.dorm_status)) return res.status(400).json({ error: "You have already applied for a dormitory place." });
  db.prepare("UPDATE applications SET dorm_requested = 1, dorm_status = 'submitted', dorm_requested_at = datetime('now'), dorm_comment = NULL WHERE id = ?").run(app.id);
  db.notify(req.user.id, "Dormitory application submitted. The housing office will review it; a request does not guarantee a place.", { type: "info", title: "Dormitory", link: "/dashboard.html#/dorm", category: "application" });
  res.json({ ok: true, dorm_status: "submitted" });
});

router.delete("/me/dorm", ...applicantOnly, (req, res) => {
  const app = workflow.getApplicationForUser(req.user.id);
  if (!["submitted", "approved"].includes(app.dorm_status)) return res.status(400).json({ error: "There is no active dormitory application to cancel." });
  db.transaction(() => {
    if (app.dorm_status === "approved") db.prepare("UPDATE settings SET dorm_taken_spots = MAX(dorm_taken_spots - 1, 0) WHERE id = 1").run();
    db.prepare("UPDATE applications SET dorm_status = 'cancelled' WHERE id = ?").run(app.id);
  })();
  res.json({ ok: true, dorm_status: "cancelled" });
});

// ---------- Notifications (every signed-in role) ----------
router.get("/notifications", requireAuth, (req, res) => {
  const rows = db.prepare("SELECT id, message, title, type, link, is_read, created_at, category, CASE WHEN email_status = 'sent' THEN 1 ELSE 0 END AS emailed FROM notifications WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 200").all(req.user.id);
  res.set("Cache-Control", "no-store");
  res.json(rows);
});

router.get("/notifications/unread-count", requireAuth, (req, res) => {
  res.json({ unread: db.prepare("SELECT COUNT(*) c FROM notifications WHERE user_id = ? AND is_read = 0").get(req.user.id).c });
});

router.patch("/notifications/:id/read", requireAuth, (req, res) => {
  const result = db.prepare("UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?").run(v.toInt(req.params.id), req.user.id);
  if (!result.changes) return res.status(404).json({ error: "Notification not found." });
  res.json({ ok: true });
});

router.post("/notifications/read-all", requireAuth, (req, res) => {
  const result = db.prepare("UPDATE notifications SET is_read = 1 WHERE user_id = ? AND is_read = 0").run(req.user.id);
  res.json({ ok: true, updated: result.changes });
});

module.exports = router;
module.exports.UNT_PARTS = UNT_PARTS;
module.exports.UNT_MAX_TOTAL = UNT_MAX_TOTAL;
module.exports.UNT_TEST_YEAR = UNT_TEST_YEAR;
