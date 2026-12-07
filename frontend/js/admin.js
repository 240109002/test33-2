/* Administrator dashboard: every configuration item is stored through /api/admin. */
(function () {
  if (!requireLogin("admin")) return;
  const { esc, fmtDate, fmtDateTime, busy } = UI;
  const $ = (id) => document.getElementById(id);
  const ROUTES = {
    faculties: "Faculties",
    programs: "Programs & rules",
    requirements: "Document checklist",
    deadlines: "Deadlines",
    faq: "FAQ",
    announcements: "Announcements",
    settings: "Settings",
    users: "Users & staff",
    resets: "Password resets",
    audit: "Audit log",
  };
  const verifiedTag = (v) => (v ? '<span class="tag-verified">Verified</span>' : '<span class="tag-unverified">Unverified</span>');
  // Each page: one toolbar row (filters left, actions right) and one panel whose table scrolls inside,
  // so the page itself never scrolls on a computer. The page name is already in the top bar.
  const toolbar = (left = "", right = "") => `<div class="ad-toolbar"><div class="ad-tools">${left}</div><div class="ad-actions">${right}</div></div>`;
  const panel = (html, cls = "") => `<section class="card ad-panel ${cls}"><div class="card-body">${html}</div></section>`;
  const search = (id, value, placeholder) => `<label class="ad-search"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input id="${id}" type="search" value="${esc(value || "")}" placeholder="${esc(placeholder)}" aria-label="${esc(placeholder)}"></label>`;
  const pick = (id, label, options, value) => `<select id="${id}" class="ad-select" aria-label="${esc(label)}">${options.map((o) => `<option value="${esc(o.value)}"${String(o.value) === String(value ?? "") ? " selected" : ""}>${esc(o.label)}</option>`).join("")}</select>`;
  const onOff = (v, on = "Active", off = "Inactive") => `<span class="ad-state ${v ? "on" : "off"}">${v ? on : off}</span>`;
  const rowActions = (id, { edit = "Edit", del = true, extra = "" } = {}) => `<div class="inline-actions ad-row-actions">${extra}<button class="btn secondary small" type="button" data-edit="${id}">${edit}</button>${del ? `<button class="btn ghost small ad-del" type="button" data-del="${id}" aria-label="Delete" title="Delete"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg></button>` : ""}</div>`;
  const table = (head, rows, empty = "Nothing here yet.") =>
    `<div class="table-wrap"><table class="data-table responsive"><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows.length ? rows.join("") : `<tr><td colspan="${head.length}">${UI.empty(empty)}</td></tr>`}</tbody></table></div>`;
  const td = (label, html) => `<td data-label="${esc(label)}">${html}</td>`;
  function showError(error) {
    const box = $("globalError");
    box.textContent = error.message || String(error);
    box.hidden = false;
    setTimeout(() => (box.hidden = true), 8000);
  }
  const send = (path, method, body) => api(path, { method, body: JSON.stringify(body || {}) });
  async function remove(path, label, after) {
    if (!(await UI.confirmDialog(`Delete ${label}?`, "This cannot be undone. If the item is in use, deactivate it instead.", "Delete", true))) return;
    try {
      await api(path, { method: "DELETE" });
      showToast("Deleted.", "success");
      after();
    } catch (error) {
      showError(error);
    }
  }
  // "Quality" checks for admin forms (the server checks the same). Each returns a message, or "" when fine.
  const NON_LATIN = /[^\P{L}A-Za-z]/u;
  const Q = {
    english: (v) => (NON_LATIN.test(v) ? "Use English (Latin letters) only" : ""),
    words: (v) => Q.english(v) || ((v.match(/[A-Za-z]/g) || []).length < 3 ? "Write real words, not only numbers or symbols" : ""),
    facultyCode: (v) => (/^[A-Z]{2,10}$/.test(v) ? "" : "2–10 English letters, no digits (e.g. ENS)"),
    facultyName: (v) => Q.english(v) || (/^[A-Za-z][A-Za-z &'’,.()\-–]*$/.test(v) && v.replace(/[^A-Za-z]/g, "").length >= 3 ? "" : "English letters only, no digits (e.g. Business School)"),
    programCode: (v) => (/^(?=.*[A-Z])(?=.*\d)[0-9A-Z]{5,12}$/.test(v) ? "" : "Mix letters and digits, 5–12 characters (e.g. 6B04101)"),
    reqCode: (v) => (/^[a-z][a-z0-9_]{1,39}$/.test(v) ? "" : "Lowercase English letters, digits or _, starting with a letter"),
  };
  // Search box that filters the rows already on the page (no reload, so the cursor never jumps).
  const filterState = {};
  function liveFilter(key, inputId) {
    const box = $(`view-${key}`);
    const input = box.querySelector(`#${inputId}`);
    const apply = () => {
      const words = input.value.toLowerCase().split(/\s+/).filter(Boolean);
      filterState[key] = input.value;
      const rows = [...box.querySelectorAll(".ad-panel tbody > tr:not(.ad-nomatch)")];
      let n = 0;
      rows.forEach((r) => {
        const out = words.length > 0 && !words.every((w) => r.textContent.toLowerCase().includes(w));
        r.classList.toggle("ad-filtered", out);
        if (!out) n += 1;
      });
      const tbody = box.querySelector(".ad-panel tbody");
      let none = tbody && tbody.querySelector(".ad-nomatch");
      if (tbody && !none) {
        none = document.createElement("tr");
        none.className = "ad-nomatch";
        none.innerHTML = `<td colspan="${box.querySelectorAll(".ad-panel thead th").length}">${UI.empty("Nothing matches your search.")}</td>`;
        tbody.append(none);
      }
      if (none) none.hidden = !(words.length && !n && rows.length);
      paginate(key);
    };
    input.value = filterState[key] || "";
    input.oninput = apply;
    if (input.value) setTimeout(apply);
  }
  const cache = {};
  async function settings() {
    return (cache.settings ||= await api("/admin/settings"));
  }

  const views = {};
  const router = UI.router({ labels: ROUTES, fallback: "faculties", onChange: (key) => views[key] && views[key]().catch(showError) });

  /* ---------------- Faculties ---------------- */
  const facultyFields = (f = {}) => [
    { name: "code", label: "Code", required: true, value: f.code, hint: "English letters, e.g. ENS", maxlength: 10, allow: /[A-Za-z]/, upper: true, check: Q.facultyCode },
    { name: "name", label: "Name", required: true, value: f.name, maxlength: 100, allow: /[^0-9]/, check: Q.facultyName },
    { name: "description", label: "Description", type: "textarea", rows: 3, value: f.description, full: true, maxlength: 1000, check: Q.english },
    { name: "sort_order", label: "Order", type: "number", value: f.sort_order ?? 0, min: 0, max: 1000 },
    { name: "is_active", label: "Active (visible to applicants)", type: "checkbox", value: f.is_active ?? 1 },
    { name: "image", label: "Picture", type: "image", value: f.image || "", hint: "JPG, PNG or WEBP, up to 2 MB, square works best." },
  ];
  // Saves the faculty, then its picture (uploaded separately as a file).
  const saveFaculty = async (id, values) => {
    const { image, ...data } = values;
    const res = id ? await send(`/admin/faculties/${id}`, "PUT", data) : await send("/admin/faculties", "POST", data);
    const fid = id || res.id;
    if (image && image.file) {
      const fd = new FormData();
      fd.append("file", image.file);
      await api(`/admin/faculties/${fid}/image`, { method: "PUT", body: fd });
    } else if (image && image.removed && id) await send(`/admin/faculties/${fid}/image`, "DELETE");
  };
  // Faculties as a bar of tabs; the details of a faculty appear only after its tab is clicked.
  let openFaculty = null;
  views.faculties = async () => {
    const box = $("view-faculties");
    const s = await settings();
    const [rows, programs] = await Promise.all([api("/admin/faculties"), api(`/admin/programs?year=${s.current_admission_year}`)]);
    cache.faculties = rows;
    if (openFaculty && !rows.some((f) => f.id === openFaculty)) openFaculty = null;
    const badge = (f, cls) => (f.image ? `<img class="${cls}" src="${esc(f.image)}" alt="" width="40" height="40" loading="lazy">` : `<span class="${cls} fac-code">${esc(f.code)}</span>`);
    const tab = (f) => `<button type="button" class="fac-tab${f.id === openFaculty ? " on" : ""}${f.is_active ? "" : " off"}" data-tab="${f.id}" aria-pressed="${f.id === openFaculty}">${badge(f, "fac-tab-img")}<span class="fac-tab-text"><strong>${esc(f.name)}</strong><span class="muted small">${esc(f.code)}${f.is_active ? "" : " · inactive"}</span></span></button>`;
    const detail = (f) => {
      const list = programs.filter((p) => p.faculty_id === f.id);
      const apps = list.reduce((n, p) => n + (p.application_count || 0), 0);
      const open = list.filter((p) => p.is_active && p.accepting_applications).length;
      return `<section class="card ad-panel fac-card fac-detail${f.is_active ? "" : " off"}"><div class="card-body">
        <header class="fac-head">
          ${badge(f, "fac-img")}
          <div class="fac-title"><h3>${esc(f.name)}</h3><div class="fac-sub"><span class="fac-tag">${esc(f.code)}</span>${onOff(f.is_active)}</div></div>
          ${rowActions(f.id, { del: !f.program_count, extra: `<button class="btn ghost small" type="button" data-open="${f.id}" title="Open this faculty on Programs & rules">Programs →</button>` })}
        </header>
        ${f.description ? `<p class="fac-desc muted">${esc(f.description)}</p>` : ""}
        <div class="fac-facts"><div><strong>${list.length}</strong><span>programs</span></div><div><strong>${open}</strong><span>accepting</span></div><div><strong>${apps}</strong><span>applications</span></div></div>
        <ul class="fac-programs ad-scroll">${list.length ? list.map((p) => `<li class="${p.is_active ? "" : "off"}"><span class="fac-pcode">${esc(p.code)}</span><span class="ad-ellipsis" title="${esc(p.name)}">${esc(p.name)}</span><span class="fac-papps" title="Applications">${p.application_count || 0}</span></li>`).join("") : '<li class="fac-empty muted small">No programs yet.</li>'}</ul>
      </div></section>`;
    };
    const current = rows.find((f) => f.id === openFaculty);
    box.innerHTML = `${toolbar("", '<button class="btn" type="button" data-add>Add faculty</button>')}
      ${rows.length ? `<div class="fac-tabs" role="group" aria-label="Faculties">${rows.map(tab).join("")}</div>` : ""}
      ${current ? detail(current) : panel(`<div class="fac-pick-hint">${UI.empty(rows.length ? "Choose a faculty above to see its programs and details." : "No faculties yet.")}</div>`, "fac-hint-panel")}`;
    box.querySelector("[data-add]").onclick = () => UI.formModal({ title: "Add faculty", size: "md", fields: facultyFields(), onSubmit: (v) => saveFaculty(null, v) }).then((r) => r && views.faculties());
    box.onclick = (e) => {
      const tb = e.target.closest("[data-tab]");
      if (tb) {
        const id = Number(tb.dataset.tab);
        openFaculty = openFaculty === id ? null : id;
        views.faculties();
        return;
      }
      const ed = e.target.closest("[data-edit]");
      if (ed) {
        const f = rows.find((x) => x.id === Number(ed.dataset.edit));
        UI.formModal({ title: `Edit ${f.name}`, size: "md", fields: facultyFields(f), onSubmit: (v) => saveFaculty(f.id, v) }).then((r) => r && views.faculties());
      }
      const del = e.target.closest("[data-del]");
      if (del) remove(`/admin/faculties/${del.dataset.del}`, "this faculty", () => { openFaculty = null; views.faculties(); });
      const op = e.target.closest("[data-open]");
      if (op) {
        $("view-programs").dataset.faculty = op.dataset.open;
        location.hash = "#/programs";
      }
    };
  };

  /* ---------------- Programs & admission rules ---------------- */
  let programYear = null;
  views.programs = async () => {
    const box = $("view-programs");
    const s = await settings();
    programYear ||= s.current_admission_year;
    box.innerHTML = UI.loading();
    const [programs, faculties, combos, reqs] = await Promise.all([api(`/admin/programs?year=${programYear}`), api("/admin/faculties"), api("/admin/combinations"), api("/admin/document-requirements")]);
    const filterFaculty = box.dataset.faculty || "";
    const q = (box.dataset.q || "").toLowerCase();
    const shown = programs.filter((p) => (!filterFaculty || String(p.faculty_id) === filterFaculty) && (!q || `${p.code} ${p.name}`.toLowerCase().includes(q)));
    box.innerHTML = `${toolbar(
      `${search("pQ", box.dataset.q, "Code or name")}${pick("pFac", "Faculty", [{ value: "", label: "All faculties" }, ...faculties.map((f) => ({ value: f.id, label: f.name }))], filterFaculty)}<label class="ad-year" title="Admission year">Year <input id="pYear" type="number" min="2020" max="2100" value="${programYear}" aria-label="Admission year"></label>`,
      `<button class="btn secondary" type="button" data-copy>Copy rules</button><button class="btn" type="button" data-add>Add program</button>`
    )}
      ${panel(table(
          ["Code", "Program", "Combinations", `Rules ${programYear}`, "Status", ""],
          shown.map((p) => {
            const r = p.rule;
            return `<tr>${td("Code", `<strong>${esc(p.code)}</strong>`)}${td("Program", `${esc(p.name)}<div class="muted small">${esc(p.faculty_name || "No faculty")} · ${p.application_count} applications</div>`)}${td("Combinations", `<span class="small">${esc(p.combinations.join(", ") || "None")}</span>`)}
              ${td(`Rules ${programYear}`, r ? `<span class="small">Grant ${r.grant_min_score ?? "—"} · Paid ${r.paid_min_score ?? "—"}</span>` : '<span class="err small">No rules</span>')}
              ${td("Status", `${p.is_active ? (p.accepting_applications ? UI.badge("Accepting", "badge-approved") : UI.badge("Closed", "badge-pending")) : UI.badge("Inactive", "badge-neutral")}`)}
              ${td("", rowActions(p.id, { extra: `<button class="btn secondary small" type="button" data-rule="${p.id}">Rules</button>` }))}</tr>`;
          }),
          "No programs match."
        ))}`;
    let t;
    box.querySelector("#pQ").oninput = (e) => {
      clearTimeout(t);
      t = setTimeout(() => {
        box.dataset.q = e.target.value;
        views.programs().then(() => {
          const i = box.querySelector("#pQ");
          i.focus();
          i.setSelectionRange(i.value.length, i.value.length);
        });
      }, 300);
    };
    box.querySelector("#pFac").onchange = (e) => {
      box.dataset.faculty = e.target.value;
      views.programs();
    };
    box.querySelector("#pYear").onchange = (e) => {
      const y = Number(e.target.value);
      if (y >= 2020 && y <= 2100) {
        programYear = y;
        views.programs();
      }
    };
    const FORMATS = ["Full-time", "Part-time", "Evening", "Distance"];
    const programFields = (p = {}) => {
      const formats = [...new Set([...FORMATS, ...(p.study_formats || [])])];
      const years = [...new Set([2, 3, 4, 5, 6, p.duration_years || 4])].sort((a, b) => a - b);
      return [
        { name: "code", label: "Program code", required: true, value: p.code, hint: "Letters and digits, e.g. 6B06101", maxlength: 12, allow: /[A-Za-z0-9]/, upper: true, check: Q.programCode },
        { name: "name", label: "Official name", required: true, value: p.name, maxlength: 150, check: Q.words },
        { name: "faculty_id", label: "Faculty", type: "select", required: true, value: p.faculty_id, options: [{ value: "", label: "Choose…" }, ...faculties.map((f) => ({ value: f.id, label: f.name }))] },
        { name: "duration_years", label: "Duration", type: "select", value: p.duration_years ?? 4, options: years.map((y) => ({ value: y, label: `${y} years` })) },
        { name: "study_formats", label: "Study formats", type: "chips", required: true, full: true, value: p.study_formats || ["Full-time"], options: formats.map((f) => ({ value: f, label: f })) },
        { name: "combination_ids", label: "Accepted UNT subject combinations", type: "multipick", full: true, value: p.combination_ids || [], options: combos.map((c) => ({ value: c.id, label: `${c.name}${c.is_active ? "" : " (inactive)"}` })) },
        { name: "description", label: "Description", type: "textarea", rows: 2, value: p.description, full: true, maxlength: 1000, check: Q.english },
        { name: "is_active", label: "Active", type: "checkbox", value: p.is_active ?? true },
        { name: "accepting_applications", label: "Accepting applications", type: "checkbox", value: p.accepting_applications ?? true },
        { name: "data_verified", label: "Data verified (official SDU source)", type: "checkbox", value: p.data_verified, full: true },
      ];
    };
    // Fields no longer shown in the form keep their saved values.
    const keepProgram = (p = {}) => ({ languages: p.languages || [], document_requirement_ids: p.document_requirement_ids || [], notes: p.notes || "" });
    box.querySelector("[data-add]").onclick = () => UI.formModal({ title: "Add program", size: "lg", fields: programFields(), onSubmit: (v) => send("/admin/programs", "POST", { ...keepProgram(), ...v }) }).then((r) => r && views.programs());
    box.querySelector("[data-copy]").onclick = () =>
      UI.formModal({
        title: "Copy admission rules",
        intro: "Creates rules for the target year from the source year. Programs that already have rules in the target year are skipped. Grant data and tuition are not copied.",
        fields: [
          { name: "from_year", label: "From year", type: "number", required: true, value: programYear },
          { name: "to_year", label: "To year", type: "number", required: true, value: programYear + 1 },
        ],
        submitLabel: "Copy",
        onSubmit: async (v) => {
          const r = await send("/admin/rules/copy", "POST", v);
          showToast(`${r.created} rule(s) created.`, "success");
        },
      });
    box.onclick = (e) => {
      const ed = e.target.closest("[data-edit]");
      if (ed) {
        const p = programs.find((x) => x.id === Number(ed.dataset.edit));
        UI.formModal({ title: `Edit ${p.code}`, size: "lg", fields: programFields(p), onSubmit: (v) => send(`/admin/programs/${p.id}`, "PUT", { ...keepProgram(p), ...v }) }).then((r) => r && views.programs());
      }
      const ru = e.target.closest("[data-rule]");
      if (ru) {
        const p = programs.find((x) => x.id === Number(ru.dataset.rule));
        const r = p.rule || {};
        const tri = (v) => (v === null || v === undefined ? "" : v ? "1" : "0");
        UI.formModal({
          title: `Admission rules ${programYear}: ${p.code} ${p.name}`,
          size: "lg",
          cols: 3,
          fields: [
            { name: "data_status", label: "Status", type: "select", value: r.data_status || "needs_verification", options: [{ value: "verified", label: "Verified for this admission year" }, { value: "needs_verification", label: "Needs verification" }, { value: "missing", label: "Not published yet" }, { value: "outdated", label: "Outdated" }] },
            { name: "grant_min_score", label: "Grant threshold", type: "number", value: r.grant_min_score, min: 0, max: 140 },
            { name: "paid_min_score", label: "Paid-study threshold", type: "number", value: r.paid_min_score, min: 0, max: 140 },
            { name: "min_profile_score", label: "Minimum per profile subject", type: "number", value: r.min_profile_score, min: 0, max: 50 },
            { name: "grant_available", label: "State grant places", type: "select", value: tri(r.grant_available), options: [{ value: "", label: "Unknown" }, { value: "1", label: "Available" }, { value: "0", label: "Not available" }] },
            { name: "grant_quota", label: "Grant quota (places)", type: "number", value: r.grant_quota, min: 0 },
            { name: "grant_reference_score", label: "Last year's grant score", type: "number", value: r.grant_reference_score, min: 0, max: 140, hint: "History only, never a cut-off" },
            { name: "entrance_exam", label: "Entrance or special exam", value: r.entrance_exam, maxlength: 200, hint: "Applicants get category E until it is checked", full: true },
            { name: "paid_available", label: "Paid study available", type: "checkbox", value: r.paid_available ?? 1, full: true },
          ],
          // Fields that are no longer in the form keep their saved values.
          onSubmit: (v) => send(`/admin/programs/${p.id}/rules/${programYear}`, "PUT", { combination_note: r.combination_note, min_total_score: r.min_total_score, tuition_amount: r.tuition_amount, tuition_currency: r.tuition_currency, tuition_year: r.tuition_year, extra_requirements: r.extra_requirements, source_note: r.source_note, ...v, source_url: r.source_url || p.official_url || "", grant_available: v.grant_available === "" ? null : v.grant_available === "1" }),
        }).then((res) => res && views.programs());
      }
      const del = e.target.closest("[data-del]");
      if (del) remove(`/admin/programs/${del.dataset.del}`, "this program", views.programs);
    };
  };

  function ruleStatusTag(status) {
    const map = { verified: ["tag-verified", "Verified"], needs_verification: ["tag-unverified", "Needs verification"], missing: ["tag-tba", "Not published"], outdated: ["tag-unverified", "Outdated"] };
    const [cls, label] = map[status] || map.needs_verification;
    return `<span class="${cls}">${label}</span>`;
  }

  /* ---------------- Document requirements ---------------- */
  views.requirements = async () => {
    const box = $("view-requirements");
    const rows = await api("/admin/document-requirements");
    const fields = (r = {}) => [
      { name: "code", label: "Code", required: true, value: r.code, hint: "e.g. military_id", maxlength: 40, allow: /[A-Za-z0-9_]/, lower: true, check: Q.reqCode },
      { name: "name", label: "Name shown to applicants", required: true, value: r.name, maxlength: 80, check: Q.words },
      { name: "description", label: "Instructions", type: "textarea", rows: 3, value: r.description, full: true, maxlength: 500, check: Q.english },
      { name: "accepted_formats", label: "Accepted formats", type: "chips", required: true, value: String(r.accepted_formats || "pdf,jpg,jpeg,png").split(","), options: ["pdf", "jpg", "jpeg", "png"].map((x) => ({ value: x, label: x.toUpperCase() })) },
      { name: "sort_order", label: "Order", type: "number", value: r.sort_order ?? 0, min: 0, max: 1000 },
      { name: "is_required", label: "Required", type: "checkbox", value: r.is_required ?? 1 },
      { name: "is_active", label: "Active", type: "checkbox", value: r.is_active ?? 1 },
      { name: "applies_to_all", label: "Applies to every program", type: "checkbox", value: r.applies_to_all ?? 1, full: true },
    ];
    const reqBody = (v) => ({ ...v, accepted_formats: v.accepted_formats.join(",") });
    box.innerHTML = `${toolbar("", '<button class="btn" type="button" data-add>Add requirement</button>')}
      ${panel(table(["Name", "Formats", "Required", "Scope", "Files", "Status", ""], rows.map((r) => `<tr>${td("Name", `<strong>${esc(r.name)}</strong><div class="muted small">${esc(r.code)}</div>`)}${td("Formats", esc(r.accepted_formats))}${td("Required", r.is_required ? "Required" : "Optional")}${td("Scope", r.applies_to_all ? "All programs" : "Selected programs")}${td("Files", r.document_count)}${td("Status", onOff(r.is_active))}${td("", rowActions(r.id))}</tr>`)))}`;
    box.querySelector("[data-add]").onclick = () => UI.formModal({ title: "Add document requirement", size: "md", fields: fields(), onSubmit: (v) => send("/admin/document-requirements", "POST", reqBody(v)) }).then((r) => r && views.requirements());
    box.onclick = (e) => {
      const ed = e.target.closest("[data-edit]");
      if (ed) {
        const r = rows.find((x) => x.id === Number(ed.dataset.edit));
        UI.formModal({ title: `Edit ${r.name}`, size: "md", fields: fields(r), onSubmit: (v) => send(`/admin/document-requirements/${r.id}`, "PUT", reqBody(v)) }).then((x) => x && views.requirements());
      }
      const del = e.target.closest("[data-del]");
      if (del) {
        // Any requirement can be deleted; when applicants uploaded files for it, the warning says how many go with it.
        const r = rows.find((x) => x.id === Number(del.dataset.del));
        const files = r.document_count;
        UI.confirmDialog(`Delete “${r.name}”?`, files ? `Applicants have uploaded ${files} file(s) for it. They will be deleted too, and the applications are checked again. This cannot be undone.` : "This cannot be undone. Applicants will no longer see it in the checklist.", "Delete", true).then(async (ok) => {
          if (!ok) return;
          try {
            await api(`/admin/document-requirements/${r.id}${files ? "?with_files=1" : ""}`, { method: "DELETE" });
            showToast("Deleted.", "success");
            views.requirements();
          } catch (error) {
            showError(error);
          }
        });
      }
    };
  };

  /* ---------------- Deadlines ---------------- */
  const KINDS = [
    { value: "general", label: "General" },
    { value: "documents", label: "Documents (done when all are uploaded)" },
    { value: "program", label: "Program choice" },
    { value: "submission", label: "Application submission" },
    { value: "exam", label: "Entrance or special exam" },
    { value: "enrollment", label: "Final documents / enrollment" },
    { value: "payment", label: "Tuition payment / contract" },
    { value: "dormitory", label: "Dormitory" },
  ];
  // "20 Jun – 20 Jul 2027": the start date drops the year when both dates are in the same year.
  const shortDay = (start, due) => (String(start).slice(0, 4) === String(due).slice(0, 4) ? UI.parseStamp(start).toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : fmtDate(start));
  views.deadlines = async () => {
    const box = $("view-deadlines");
    const s = await settings();
    if (!box.dataset.year) box.dataset.year = String(s.current_admission_year);
    const yearFilter = box.dataset.year;
    const [rows, programs] = await Promise.all([api(`/admin/deadlines${yearFilter === "all" ? "" : `?year=${encodeURIComponent(yearFilter)}`}`), api("/admin/programs")]);
    const kindOptions = (d) => (d.kind === "unt" ? [...KINDS, { value: "unt", label: "UNT results (retired)" }] : KINDS);
    const fields = (d = {}) => [
      { name: "title", label: "Title", required: true, value: d.title, full: true, maxlength: 100, check: Q.words },
      { name: "start_date", label: "Start date (optional)", type: "date", value: d.start_date },
      { name: "due_date", label: "Due date", type: "date", value: d.due_date },
      { name: "estimated_period", label: "Estimated period", value: d.estimated_period, placeholder: "If no exact date, e.g. August 2027", maxlength: 60, check: Q.english },
      { name: "applicant_group", label: "Applicant group", value: d.applicant_group, placeholder: "e.g. All applicants", maxlength: 120, check: Q.english },
      { name: "kind", label: "Linked step", type: "select", value: d.kind || "general", options: kindOptions(d) },
      { name: "admission_year", label: "Admission year", type: "number", value: d.admission_year ?? s.current_admission_year, min: 2020, max: 2100 },
      { name: "program_id", label: "Only for program", type: "select", value: d.program_id ?? "", options: [{ value: "", label: "All programs" }, ...programs.map((p) => ({ value: p.id, label: `${p.code} ${p.name}` }))] },
      { name: "is_active", label: "Active", type: "checkbox", value: d.is_active ?? 1 },
      { name: "description", label: "Description", type: "textarea", rows: 2, value: d.description, full: true, maxlength: 500, check: Q.english },
    ];
    // The source link is no longer edited here; an existing link is kept.
    const dlBody = (v, d = {}) => ({ ...v, source_url: d.source_url || "" });
    const years = [...new Set([s.current_admission_year - 1, s.current_admission_year, s.current_admission_year + 1])];
    box.innerHTML = `${toolbar(`${search("dlQ", "", "Search deadlines")}${pick("dlYear", "Admission year", [...years.map((y) => ({ value: y, label: String(y) })), { value: "all", label: "All years" }], yearFilter)}`, '<button class="btn" type="button" data-add>Add deadline</button>')}
      ${panel(table(["Date", "Title", "Group", "Year", ""], rows.map((d) => `<tr>${td("Date", `<span class="ad-date">${d.due_date ? `${d.start_date ? `${shortDay(d.start_date, d.due_date)} – ` : ""}${fmtDate(d.due_date)}` : esc(d.estimated_period || "Not set")}</span>`)}${td("Title", esc(d.title))}${td("Group", esc(d.applicant_group || (d.program_code ? d.program_code : "All")))}${td("Year", `${esc(d.admission_year ?? "Any")}${d.is_active ? "" : ` ${onOff(false)}`}`)}${td("", rowActions(d.id))}</tr>`), "No deadlines for this year."))}`;
    box.querySelector("#dlYear").onchange = (e) => { box.dataset.year = e.target.value; views.deadlines(); };
    liveFilter("deadlines", "dlQ");
    box.querySelector("[data-add]").onclick = () => UI.formModal({ title: "Add deadline", size: "md", fields: fields(), onSubmit: (v) => send("/admin/deadlines", "POST", dlBody(v)) }).then((r) => r && views.deadlines());
    box.onclick = (e) => {
      const ed = e.target.closest("[data-edit]");
      if (ed) {
        const d = rows.find((x) => x.id === Number(ed.dataset.edit));
        UI.formModal({ title: "Edit deadline", size: "md", fields: fields(d), onSubmit: (v) => send(`/admin/deadlines/${d.id}`, "PUT", dlBody(v, d)) }).then((r) => r && views.deadlines());
      }
      const del = e.target.closest("[data-del]");
      if (del) remove(`/admin/deadlines/${del.dataset.del}`, "this deadline", views.deadlines);
    };
  };

  /* ---------------- FAQ ---------------- */
  views.faq = async () => {
    const box = $("view-faq");
    const [rows, missed] = await Promise.all([api("/admin/faq"), api("/admin/faq/missed").catch(() => [])]);
    const helpful = (f) => (f.helpful_yes + f.helpful_no ? `${Math.round((f.helpful_yes / (f.helpful_yes + f.helpful_no)) * 100)}% <span class="muted small">(${f.helpful_yes}/${f.helpful_yes + f.helpful_no})</span>` : '<span class="muted">—</span>');
    const fields = (f = {}) => [
      { name: "question", label: "Question", required: true, value: f.question, full: true, maxlength: 150, check: Q.words },
      { name: "answer", label: "Answer", type: "textarea", rows: 4, required: true, value: f.answer, full: true, maxlength: 1000, check: Q.words },
      { name: "category", label: "Category", value: f.category, maxlength: 40, check: Q.english },
      { name: "sort_order", label: "Order", type: "number", value: f.sort_order ?? 0, min: 0, max: 1000 },
      { name: "is_published", label: "Published (shown on the Help & FAQ page)", type: "checkbox", value: f.is_published ?? 1, full: true },
    ];
    const q = (box.dataset.q || "").toLowerCase();
    const cat = box.dataset.cat || "";
    const cats = [...new Set(rows.map((f) => f.category).filter(Boolean))].sort();
    const shown = rows.filter((f) => (!cat || f.category === cat) && (!q || `${f.question} ${f.answer}`.toLowerCase().includes(q)));
    box.innerHTML = `${toolbar(
      `${search("fQ", box.dataset.q, "Search questions")}${pick("fCat", "Category", [{ value: "", label: "All topics" }, ...cats.map((c) => ({ value: c, label: c }))], cat)}`,
      `${missed.length ? `<button class="btn secondary" type="button" data-missed>Unanswered <span class="ad-count">${missed.length}</span></button>` : ""}<button class="btn" type="button" data-add>Add question</button>`
    )}
      ${panel(table(["Question", "Topic", "Views", "Helpful", "Status", ""], shown.map((f) => `<tr>${td("Question", `<strong>${esc(f.question)}</strong><div class="muted small ad-clamp">${esc(f.answer)}</div>`)}${td("Topic", esc(f.category || "—"))}${td("Views", f.view_count || 0)}${td("Helpful", helpful(f))}${td("Status", onOff(f.is_published, "Published", "Hidden"))}${td("", rowActions(f.id))}</tr>`), "No questions match."))}`;
    let ft;
    box.querySelector("#fQ").oninput = (e) => {
      clearTimeout(ft);
      ft = setTimeout(() => {
        box.dataset.q = e.target.value;
        views.faq().then(() => { const i = box.querySelector("#fQ"); i.focus(); i.setSelectionRange(i.value.length, i.value.length); });
      }, 250);
    };
    box.querySelector("#fCat").onchange = (e) => { box.dataset.cat = e.target.value; views.faq(); };
    const missedBtn = box.querySelector("[data-missed]");
    if (missedBtn)
      missedBtn.onclick = () => {
        UI.infoModal("Searches with no answer", `<ul class="ad-missed">${missed.map((m) => `<li><span>“${esc(m.query)}”</span><span class="muted small">${m.times}× · ${fmtDate(m.last_at)}</span><button class="btn secondary small" type="button" data-answer="${esc(m.query)}">Add answer</button></li>`).join("")}</ul>`, { wide: false });
        document.querySelector(".ad-missed").onclick = (e) => {
          const b = e.target.closest("[data-answer]");
          if (!b) return;
          document.querySelector(".modal-backdrop [data-close]")?.click();
          UI.formModal({ title: "Add FAQ entry", size: "md", fields: fields({ question: b.dataset.answer }), onSubmit: (v) => send("/admin/faq", "POST", v) }).then((r) => r && views.faq());
        };
      };
    box.querySelector("[data-add]").onclick = () => UI.formModal({ title: "Add FAQ entry", size: "md", fields: fields(), onSubmit: (v) => send("/admin/faq", "POST", v) }).then((r) => r && views.faq());
    box.onclick = (e) => {
      const ans = e.target.closest("[data-answer]");
      if (ans) UI.formModal({ title: "Add FAQ entry", size: "md", fields: fields({ question: ans.dataset.answer }), onSubmit: (v) => send("/admin/faq", "POST", v) }).then((r) => r && views.faq());
      const ed = e.target.closest("[data-edit]");
      if (ed) {
        const f = rows.find((x) => x.id === Number(ed.dataset.edit));
        UI.formModal({ title: "Edit FAQ entry", size: "md", fields: fields(f), onSubmit: (v) => send(`/admin/faq/${f.id}`, "PUT", v) }).then((r) => r && views.faq());
      }
      const del = e.target.closest("[data-del]");
      if (del) remove(`/admin/faq/${del.dataset.del}`, "this FAQ entry", views.faq);
    };
  };

  /* ---------------- Announcements ---------------- */
  views.announcements = async () => {
    const box = $("view-announcements");
    const rows = await api("/admin/announcements");
    box.innerHTML = `${toolbar(search("anQ", "", "Search announcements"), '<button class="btn" type="button" data-add>New announcement</button>')}
      ${panel(table(["Sent", "Title", "Message"], rows.map((a) => `<tr>${td("Sent", fmtDateTime(a.created_at))}${td("Title", `<strong>${esc(a.title)}</strong>`)}${td("Message", `<span class="ad-clamp">${esc(a.body)}</span>`)}</tr>`), "No announcements yet."))}`;
    liveFilter("announcements", "anQ");
    box.querySelector("[data-add]").onclick = () =>
      UI.formModal({
        title: "New announcement",
        size: "md",
        fields: [
          { name: "title", label: "Title", required: true, full: true, maxlength: 30, check: Q.english },
          { name: "body", label: "Message", type: "textarea", rows: 5, required: true, full: true, maxlength: 1000, check: Q.english },
        ],
        submitLabel: "Send to all applicants",
        onSubmit: async (v) => {
          const r = await send("/admin/announcements", "POST", v);
          showToast(`Sent to ${r.recipients} applicant(s).`, "success");
        },
      }).then((r) => r && views.announcements());
  };

  /* ---------------- Settings ---------------- */
  // Everything on one page, grouped in three cards; Save is active only after a change.
  views.settings = async () => {
    const box = $("view-settings");
    cache.settings = null;
    const s = await settings();
    const num = (name, label, extra = "") => `<div class="field"><label for="st-${name}">${esc(label)}</label><input id="st-${name}" name="${name}" type="number" value="${esc(s[name] ?? "")}" ${extra}><div class="field-message" hidden></div></div>`;
    const text = (name, label, type = "text") => `<div class="field"><label for="st-${name}">${esc(label)}</label><input id="st-${name}" name="${name}" type="${type}" value="${esc(s[name] ?? "")}"><div class="field-message" hidden></div></div>`;
    const sw = (name, label) => `<label class="ad-switch"><input type="checkbox" name="${name}"${s[name] ? " checked" : ""}><span class="ad-switch-ui" aria-hidden="true"></span><span>${esc(label)}</span></label>`;
    box.innerHTML = `
      <form id="settingsForm" class="ad-settings" novalidate>
        <div class="ad-toolbar ad-savebar"><div class="ad-tools"><span class="muted small">${s.updated_at ? `Saved ${fmtDateTime(s.updated_at)}` : ""}</span></div><div class="ad-actions"><button class="btn ghost" type="reset" disabled>Undo</button><button class="btn" type="submit" disabled>Save changes</button></div></div>
        <div class="banner error-banner" data-form-error hidden></div>
        <div class="ad-settings-grid">
          <div class="ad-set-col">
          <section class="card ad-set-card a-adm"><div class="card-body">
            <h3 class="ad-panel-title"><span class="nav-icon" data-icon="calendar"></span>Admission</h3>
            <div class="ad-set-fields three">${num("current_admission_year", "Year", 'min="2020" max="2100"')}${num("max_upload_mb", "Upload limit, MB", 'min="1" max="25"')}${num("deadline_reminder_days", "Reminder, days", 'min="0" max="60"')}</div>
            <div class="ad-switches">${sw("applications_open", "Applications open")}${sw("require_documents_before_unt", "Documents before UNT results")}${sw("allow_reupload_approved", "Replace approved documents")}</div>
          </div></section>
          <section class="card ad-set-card a-dorm"><div class="card-body">
            <h3 class="ad-panel-title"><span class="nav-icon" data-icon="bed"></span>Dormitory</h3>
            <div class="ad-set-fields two">${num("dorm_total_spots", "Places", 'min="0"')}<div class="field"><label>Taken</label><div class="ad-readout">${esc(s.dorm_taken_spots)} <span class="muted">/ ${esc(s.dorm_total_spots)}</span></div></div></div>
            <div class="ad-occupancy" title="${esc(s.dorm_taken_spots)} of ${esc(s.dorm_total_spots)} places taken"><div style="width:${s.dorm_total_spots ? Math.min(100, (s.dorm_taken_spots / s.dorm_total_spots) * 100) : 0}%"></div></div>
            <div class="ad-switches">${sw("dorm_enabled", "Dormitory applications open")}</div>
          </div></section>
          </div>
          <section class="card ad-set-card a-office"><div class="card-body">
            <h3 class="ad-panel-title"><span class="nav-icon" data-icon="building"></span>Admissions office</h3>
            <div class="ad-set-fields grow"><div class="field"><label for="st-submission_address">Address for originals</label><textarea id="st-submission_address" name="submission_address" rows="3" maxlength="300">${esc(s.submission_address ?? "")}</textarea><div class="field-foot"><span></span><span class="field-count" id="addrCount">${String(s.submission_address ?? "").length}/300</span></div><div class="field-message" hidden></div></div>${text("submission_hours", "Office hours")}${text("contact_email", "Email for applicants", "email")}${text("contact_phone", "Phone for applicants", "tel")}</div>
          </div></section>
        </div>
      </form>`;
    if (window.Sidebar && Sidebar.icons) Sidebar.icons(box);
    const form = $("settingsForm");
    const buttons = form.querySelectorAll(".ad-savebar button");
    const dirty = (on) => buttons.forEach((b) => (b.disabled = !on));
    form.addEventListener("input", () => dirty(true));
    const addr = form.elements.submission_address;
    addr.addEventListener("input", () => {
      $("addrCount").textContent = `${addr.value.length}/300`;
      $("addrCount").classList.toggle("near", addr.value.length >= 270);
    });
    form.addEventListener("change", () => dirty(true));
    form.addEventListener("reset", () => setTimeout(() => dirty(false)));
    form.onsubmit = async (e) => {
      e.preventDefault();
      form.querySelectorAll(".field-message").forEach((m) => (m.hidden = true));
      form.querySelector("[data-form-error]").hidden = true;
      const body = {};
      for (const el of form.elements) if (el.name) body[el.name] = el.type === "checkbox" ? el.checked : el.value;
      await busy(form.querySelector("[type=submit]"), async () => {
        try {
          await send("/admin/settings", "PUT", body);
          showToast("Settings saved.", "success");
          views.settings();
        } catch (error) {
          const fieldErrors = Object.entries(error.errors || {});
          for (const [name, message] of fieldErrors) {
            const msg = form.elements[name]?.closest(".field")?.querySelector(".field-message");
            if (msg) { msg.textContent = message; msg.hidden = false; }
          }
          if (!fieldErrors.length) { const b = form.querySelector("[data-form-error]"); b.textContent = error.message; b.hidden = false; }
        }
      });
    };
  };

  /* ---------------- Users & staff ---------------- */
  const userState = { page: 1, role: "", q: "" };
  views.users = async () => {
    const box = $("view-users");
    const params = new URLSearchParams({ page: 1, size: 500 });
    if (userState.role) params.set("role", userState.role);
    if (userState.q) params.set("q", userState.q);
    const res = await api(`/admin/users?${params}`);
    const me = getUser() || {};
    box.innerHTML = `${toolbar(
      `${search("uQ", userState.q, "Name, IIN or email")}${pick("uRole", "Role", [{ value: "", label: "All roles" }, { value: "applicant", label: "Applicants" }, { value: "officer", label: "Officers" }, { value: "admin", label: "Administrators" }], userState.role)}`,
      '<button class="btn" type="button" data-add>Add staff account</button>'
    )}
      ${panel(`${table(["Name", "IIN / email", "Role", "Status", "Last login", ""], res.rows.map((u) => `<tr>${td("Name", `${esc(u.display_name)}${u.name_needs_review ? ' <span class="tag-unverified">name to confirm</span>' : ""}`)}${td("IIN / email", `${esc(u.iin)}<div class="muted small">${esc(u.email)}</div>`)}${td("Role", `<span class="ad-role ${esc(u.role)}">${esc(u.role)}</span>`)}${td("Status", u.locked_until ? `<span class="ad-state off" title="Locked after wrong passwords until ${esc(fmtDateTime(u.locked_until))}">Locked</span>` : onOff(u.is_active))}${td("Last login", fmtDateTime(u.last_login_at))}
          ${td("", `<div class="inline-actions ad-row-actions">${u.id === me.id ? '<span class="muted small">You</span>' : `${u.role !== "applicant" ? `<button class="btn secondary small" type="button" data-role="${u.id}">Role</button>` : ""}<button class="btn secondary small" type="button" data-active="${u.id}" data-to="${u.is_active ? 0 : 1}">${u.is_active ? "Deactivate" : "Activate"}</button>${u.locked_until ? `<button class="btn secondary small" type="button" data-unlock="${u.id}">Unlock</button>` : ""}<button class="btn ghost small" type="button" data-reset="${u.id}">Reset link</button>`}</div>`)}</tr>`))}
`)}`;
    box.querySelector("#uRole").value = userState.role;
    let t;
    box.querySelector("#uQ").oninput = (e) => {
      clearTimeout(t);
      t = setTimeout(() => {
        userState.q = e.target.value.trim();
        userState.page = 1;
        views.users().then(() => box.querySelector("#uQ").focus());
      }, 300);
    };
    box.querySelector("#uRole").onchange = (e) => {
      userState.role = e.target.value;
      userState.page = 1;
      views.users();
    };
    box.querySelector("[data-add]").onclick = () =>
      UI.formModal({
        title: "Add staff account",
        intro: "Give the new staff member their temporary password in person and ask them to change it after the first login.",
        fields: [
          { name: "role", label: "Role", type: "select", required: true, value: "officer", options: [{ value: "officer", label: "Admission officer" }, { value: "admin", label: "Administrator" }] },
          { name: "first_name", label: "First name", required: true },
          { name: "last_name", label: "Last name", required: true },
          { name: "iin", label: "IIN", required: true },
          { name: "phone", label: "Phone", type: "tel", required: true, placeholder: "+7 700 000 00 00" },
          { name: "email", label: "Email", type: "email", required: true },
          { name: "password", label: "Temporary password", type: "password", required: true, hint: "At least 8 characters with a letter and a number" },
        ],
        submitLabel: "Create account",
        onSubmit: (v) => send("/admin/users", "POST", { ...v, phone: Validation.formatPhone(v.phone) }),
      }).then((r) => r && views.users());
    box.onclick = async (e) => {
      const ro = e.target.closest("[data-role]");
      if (ro) {
        const u = res.rows.find((x) => x.id === Number(ro.dataset.role));
        UI.formModal({ title: `Role of ${u.display_name}`, fields: [{ name: "role", label: "Role", type: "select", value: u.role, options: [{ value: "officer", label: "Admission officer" }, { value: "admin", label: "Administrator" }] }], onSubmit: (v) => send(`/admin/users/${u.id}`, "PUT", v) }).then((r) => r && views.users());
      }
      const ac = e.target.closest("[data-active]");
      if (ac) {
        const on = ac.dataset.to === "1";
        if (!on && !(await UI.confirmDialog("Deactivate this account?", "The user is signed out and cannot log in until the account is activated again. Their data is kept.", "Deactivate", true))) return;
        try {
          await send(`/admin/users/${ac.dataset.active}`, "PUT", { is_active: on });
          views.users();
        } catch (error) {
          showError(error);
        }
      }
      const un = e.target.closest("[data-unlock]");
      if (un) {
        try {
          await send(`/admin/users/${un.dataset.unlock}/unlock`, "POST");
          showToast("Account unlocked.", "success");
          views.users();
        } catch (error) {
          showError(error);
        }
      }
      const rs = e.target.closest("[data-reset]");
      if (rs) {
        if (!(await UI.confirmDialog("Create a password reset link?", "The link works once and expires in 60 minutes. Earlier links for this user stop working. Give it to the user through a trusted channel.", "Create link"))) return;
        try {
          const r = await send(`/admin/users/${rs.dataset.reset}/reset-link`, "POST");
          const url = location.origin + r.path;
          UI.infoModal("One-time reset link", `<p>Copy this link now; it is not shown again. It expires in ${r.expires_in_minutes} minutes.</p><div class="secret-box" style="margin:12px 0">${esc(url)}</div><button class="btn secondary small" type="button" id="copyReset">Copy link</button>`, { wide: false });
          const copy = document.getElementById("copyReset");
          copy.onclick = () => navigator.clipboard.writeText(url).then(() => showToast("Copied.", "success"), () => showToast("Copy the link manually.", "info"));
        } catch (error) {
          showError(error);
        }
      }
    };
  };

  /* ---------------- Password reset requests ---------------- */
  // The menu badge = accounts that still wait for the administrator (open request for an existing account).
  const OPEN_RESET = ["requested", "failed", "locked"];
  const setResetBadge = (n) => {
    $("countResets").textContent = n;
    $("countResets").hidden = !n;
  };
  views.resets = async () => {
    const box = $("view-resets");
    const rows = await api("/admin/password-resets");
    const labels = { requested: ["Waiting", "badge-review"], issued: ["Link issued", "badge-info"], emailed: ["Code emailed", "badge-info"], locked: ["Code locked (wrong tries)", "badge-rejected"], used: ["Used", "badge-approved"], superseded: ["Replaced", "badge-neutral"], failed: ["Email not delivered", "badge-rejected"], dismissed: ["Closed", "badge-neutral"] };
    const status = (r) => {
      if (r.status === "issued" && UI.parseStamp(r.expires_at) < new Date()) return UI.badge("Expired", "badge-neutral");
      if (r.status === "requested" && !r.user_id) return UI.badge("No account", "badge-neutral");
      const l = labels[r.status === "issued" && !r.created_by ? "emailed" : r.status] || [r.status, ""];
      return UI.badge(l[0], l[1]);
    };
    const open = (r) => r.user_id && OPEN_RESET.includes(r.status);
    setResetBadge(new Set(rows.filter(open).map((r) => r.user_id)).size);
    box.innerHTML = toolbar(search("rsQ", "", "Search name, login or status")) + panel(`${table(["Requested", "Login entered", "Account", "Status", ""], rows.map((r) => `<tr>${td("Requested", fmtDateTime(r.created_at))}${td("Login entered", esc(r.requested_login || "—"))}${td("Account", r.user_id ? `${esc(r.display_name)}<div class="muted small">${esc(r.email)} · ${esc(r.role)}</div>` : '<span class="muted">No matching account</span>')}${td("Status", status(r))}${td("", open(r) ? `<div class="inline-actions ad-row-actions"><button class="btn secondary small" type="button" data-reset="${r.user_id}">Create link</button><button class="btn ghost small" type="button" data-dismiss="${r.id}" title="Close without a link, e.g. helped in person">Close</button></div>` : "")}</tr>`), "No reset requests.")}`);
    liveFilter("resets", "rsQ");
    box.onclick = async (e) => {
      const ds = e.target.closest("[data-dismiss]");
      if (ds) {
        try {
          await send(`/admin/password-resets/${ds.dataset.dismiss}/dismiss`, "POST");
          views.resets();
        } catch (error) {
          showError(error);
        }
        return;
      }
      const rs = e.target.closest("[data-reset]");
      if (!rs) return;
      try {
        const r = await send(`/admin/users/${rs.dataset.reset}/reset-link`, "POST");
        const url = location.origin + r.path;
        await UI.infoModal("One-time reset link", `<p>Copy this link now; it is not shown again. It expires in ${r.expires_in_minutes} minutes.</p><div class="secret-box" style="margin-top:12px">${esc(url)}</div>`, { wide: false });
        views.resets();
      } catch (error) {
        showError(error);
      }
    };
  };

  /* ---------------- Audit log ---------------- */
  const auditState = { page: 1 };
  views.audit = async () => {
    const box = $("view-audit");
    const res = await api("/admin/audit?page=1&size=500");
    box.innerHTML = toolbar(search("auQ", "", "Search who, action or item")) + panel(`${table(["When", "Who", "Action", "Item", "Details"], res.rows.map((r) => `<tr>${td("When", fmtDateTime(r.created_at))}${td("Who", `${esc(r.actor_name || "—")}<div class="muted small">${esc(r.actor_role || "")}${r.ip ? ` · ${esc(r.ip)}` : ""}</div>`)}${td("Action", esc(r.action.replace(/_/g, " ")))}${td("Item", `${esc(r.entity || "")} ${esc(r.entity_id ?? "")}`)}${td("Details", `<span class="small muted ad-details" title="${esc(r.details || "")}">${esc((r.details || "").slice(0, 48))}${(r.details || "").length > 48 ? "…" : ""}</span>`)}</tr>`), "No entries yet.")}`);
    liveFilter("audit", "auQ");
  };

  // Tables never scroll: the rows are split into pages that fit the panel, with a small pager below.
  const tablePage = {};
  const fitsWindow = () => matchMedia("(min-width: 1100px) and (min-height: 600px)").matches;
  // 1 … 4 5 6 … 27: the first, the last and the pages next to the current one.
  function pageList(cur, n) {
    if (n <= 9) return [...Array(n).keys()];
    const keep = new Set([0, n - 1, cur - 1, cur, cur + 1].filter((i) => i >= 0 && i < n));
    if (cur <= 3) [1, 2, 3, 4].forEach((i) => keep.add(i));
    if (cur >= n - 4) [n - 5, n - 4, n - 3, n - 2].forEach((i) => keep.add(i));
    const out = [];
    [...keep].sort((a, b) => a - b).forEach((i, k, arr) => {
      if (k && i - arr[k - 1] > 1) out.push(null);
      out.push(i);
    });
    return out;
  }
  function paginate(key) {
    const box = $(`view-${key}`);
    const wrap = box && box.querySelector(".ad-panel .table-wrap");
    if (!wrap) return;
    const all = [...wrap.querySelectorAll("tbody > tr")];
    all.forEach((r) => {
      if (r.classList.contains("ad-filtered")) r.hidden = true;
    });
    const nomatch = wrap.querySelector(".ad-nomatch");
    const rows = all.filter((r) => !r.classList.contains("ad-filtered") && !r.classList.contains("ad-nomatch"));
    if (nomatch && !nomatch.hidden) rows.push(nomatch);
    let pager = box.querySelector(".ad-pager");
    if (!pager) {
      pager = document.createElement("div");
      pager.className = "ad-pager";
      wrap.after(pager);
    }
    rows.forEach((r) => (r.hidden = false));
    const sig = `${rows.length}`;
    if (tablePage[key]?.sig !== sig) tablePage[key] = { sig, page: 0 };
    if (!fitsWindow() || rows.length < 2) {
      pager.hidden = true;
      return;
    }
    pager.hidden = false;
    pager.innerHTML = '<span class="muted small">0</span><span class="ad-pager-dots"><button type="button">1</button></span><span class="cluster"><button class="btn ghost small" type="button">‹</button></span>';
    // Freeze the column widths of the full table, so hiding rows does not reflow the columns (and row heights).
    const tableEl = wrap.querySelector("table");
    const ths = [...tableEl.querySelectorAll("thead th")];
    tableEl.style.tableLayout = "auto";
    ths.forEach((th) => (th.style.width = ""));
    const widths = ths.map((th) => th.getBoundingClientRect().width);
    ths.forEach((th, i) => (th.style.width = `${widths[i]}px`));
    tableEl.style.tableLayout = "fixed";
    const avail = wrap.clientHeight - (wrap.querySelector("thead")?.offsetHeight || 0) - 6;
    const pages = [];
    let start = 0;
    let used = 0;
    rows.forEach((r, i) => {
      const h = r.offsetHeight;
      if (used + h > avail && i > start) {
        pages.push([start, i]);
        start = i;
        used = 0;
      }
      used += h;
    });
    pages.push([start, rows.length]);
    if (pages.length === 1) {
      pager.hidden = true;
      return;
    }
    const show = () => {
      const st = tablePage[key];
      st.page = Math.min(Math.max(0, st.page), pages.length - 1);
      const [a, b] = pages[st.page];
      rows.forEach((r, i) => (r.hidden = i < a || i >= b));
      pager.innerHTML = `<span class="muted small">${a + 1}–${b} of ${rows.length}</span>
        <span class="ad-pager-dots">${pageList(st.page, pages.length).map((i) => (i === null ? '<span class="ad-gap">…</span>' : `<button type="button" class="${i === st.page ? "on" : ""}" data-pg="${i}" aria-label="Page ${i + 1}">${i + 1}</button>`)).join("")}</span>
        <span class="cluster"><button class="btn ghost small" type="button" data-pg="prev" ${st.page ? "" : "disabled"} aria-label="Previous page">‹</button><button class="btn ghost small" type="button" data-pg="next" ${st.page < pages.length - 1 ? "" : "disabled"} aria-label="Next page">›</button></span>`;
    };
    pager.onclick = (e) => {
      const b = e.target.closest("[data-pg]");
      if (!b || b.disabled) return;
      const st = tablePage[key];
      st.page = b.dataset.pg === "prev" ? st.page - 1 : b.dataset.pg === "next" ? st.page + 1 : Number(b.dataset.pg);
      show();
    };
    show();
  }
  for (const key of Object.keys(views)) {
    const render = views[key];
    views[key] = async (...args) => {
      await render(...args);
      paginate(key);
      // Row heights change once the web font has loaded: measure again then.
      if (document.fonts && document.fonts.status !== "loaded") document.fonts.ready.then(() => paginate(key));
    };
  }
  let resizeTimer;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => paginate(router.current()), 150);
  });

  router.render();
  // Menu badge on every page, not only after Statistics was opened.
  if (router.current() !== "resets") api("/admin/badges").then((st) => setResetBadge(st.passwordResetRequests)).catch(() => {});
  void busy;
})();
