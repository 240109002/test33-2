/* Applicant dashboard. Every value shown here comes from the API (/api/me and friends);
   nothing is stored in the browser except the session token and display preferences. */
(function () {
  if (!requireLogin("applicant")) return;
  const { esc, fmtDate, fmtDateTime, fmtSize, appBadge, docBadge, untBadge, busy, relativeDays } = UI;
  const $ = (id) => document.getElementById(id);
  const ROUTES = {
    overview: "Overview",
    documents: "Documents",
    unt: "UNT results",
    faculty: "Faculty & program",
    deadlines: "Deadlines",
    notifications: "Notifications",
    dorm: "Dormitory",
    help: "Help & FAQ",
  };
  let view = null;
  let untOptions = null;
  let notifications = [];
  let helpMounted = false;


  const router = UI.router({ labels: ROUTES, fallback: "overview", aliases: { application: "faculty", submit: "faculty", program: "faculty", assessment: "faculty", eligibility: "faculty", assistant: "help" }, onChange: (key) => { renderStepper(key); renderRoute(key); } });

  function showError(error) {
    const box = $("globalError");
    box.textContent = error.message || String(error);
    box.hidden = false;
    setTimeout(() => (box.hidden = true), 8000);
  }

  // A submitted application can still be changed until the decision; the change takes it back from review.
  async function confirmChange(what) {
    if (!view.application.under_review) return true;
    return openModal({
      title: `Change your ${what}?`,
      message: `Your application is under review. If you change your ${what}, it is taken back from review and you will need to submit it again.`,
      confirmLabel: `Change ${what}`,
    });
  }
  function reopenedToast(res, text) {
    showToast(res && res.reopened ? `${text} Your application was taken back from review: submit it again when you are ready.` : text, res && res.reopened ? "info" : "success");
  }

  async function load() {
    try {
      view = await api("/me");
      $("globalError").hidden = true;
    } catch (error) {
      $("overviewBox").innerHTML = UI.errorBox(error.message);
      return;
    }
    renderChrome();
    renderRoute(router.current());
  }

  // After an API call that returns { view }, refresh without a second request.
  function apply(result) {
    if (result && result.view) view = result.view;
    renderChrome();
    renderRoute(router.current());
  }

  /* ---------------- chrome: stepper, counters, notices ---------------- */
  function stepState() {
    const s = view.document_summary;
    const status = view.application.status;
    const locked = view.application.locked;
    return [
      { key: "overview", label: "Registration", done: true },
      { key: "documents", label: "Documents", done: s.missing === 0 && s.needsCorrection === 0, partial: s.uploadedCount > 0 },
      { key: "unt", label: "UNT results", done: Boolean(view.unt && view.unt.complete && view.unt.status !== "needs_review") },
      { key: "faculty", label: "Faculty & program", done: Boolean(view.faculty && view.program) },
      { key: "application", label: "Submit", href: "faculty", done: ["accepted", "rejected", "enrollment_completed"].includes(status), partial: locked },
    ];
  }

  // Green = done, orange = where you are, grey = still to do. On a step page the orange step is that page
  // (e.g. Faculty while you pick another faculty); elsewhere it is the first step that is not done yet.
  function renderStepper(route = router.current()) {
    if (!view) return;
    const steps = stepState();
    // Faculty & program also holds the Submit step: once a program is chosen, Submit is the current step there.
    const onStep = route === "faculty" ? (steps[3].done ? 4 : 3) : steps.findIndex((s) => s.key === route && s.key !== "overview");
    const firstOpen = steps.findIndex((s) => !s.done);
    const current = onStep >= 0 ? onStep : firstOpen >= 0 ? firstOpen : steps.length - 1;
    $("stepper").innerHTML = steps
      .map((s, i) => {
        const state = i === current ? "current" : s.done ? "complete" : "todo";
        const said = i === current ? "current step" : s.done ? "done" : "not done yet";
        return `<li class="enrollment-step ${state}"><a href="#/${s.href || s.key}" ${i === current ? 'aria-current="step"' : ""} title="${esc(s.label)}: ${said}">${i + 1}. <span>${esc(s.label)}</span></a></li>`;
      })
      .join("");
  }

  let rungFor = 0; // the bell rings on load when something is unread, and again when the count grows
  function renderChrome() {
    renderStepper();
    const unread = view.unread_notifications;
    $("countNotes").textContent = unread;
    $("countNotes").hidden = !unread;
    if (unread > rungFor && window.SiteMotion) SiteMotion.ring($("countNotes").parentElement);
    rungFor = unread;
    const docsAction = view.document_summary.needsCorrection + view.document_summary.missing;
    $("countDocs").textContent = docsAction;
    $("countDocs").hidden = !docsAction;

    const notices = [];
    if (view.applicant.name_needs_review) notices.push(`<div class="banner warning-banner">We split your name automatically from your old account. Please <a href="account.html#/profile">check your first, last and middle name</a>.</div>`);
    if (view.legacy_program) notices.push(`<div class="banner info-banner">Your earlier choice “${esc(view.legacy_program.program_name)}” at ${esc(view.legacy_program.university)} is no longer available here. SDU Smart Enrollment accepts applications to Suleyman Demirel University only, so please choose an SDU program.</div>`);
    if (!view.settings.applications_open) notices.push(`<div class="banner warning-banner">Applications are currently closed. You can still view your data.</div>`);
    if (view.application.correction_requested && view.application.status === "documents_correction") {
      // Once nothing is left to fix, the banner turns from "fix this" into "now resubmit".
      const fixed = !view.document_summary.needsCorrection && !view.document_summary.missing;
      const note = view.application.correction_comment ? `<span class="alert-note">${correctionNote(view.application.correction_comment)}</span>` : "";
      notices.push(`<div class="alert-strip ${fixed ? "ready" : "todo"}" role="status">
        <span class="alert-icon" aria-hidden="true">${fixed ? "✓" : "!"}</span>
        <div class="alert-text"><strong>${fixed ? "Corrections done — resubmit your application" : "The admissions office asked for corrections"}</strong>${fixed ? '<span class="alert-note">The office will check your application again after you resubmit.</span>' : note}</div>
        <a class="btn small ${fixed ? "" : "secondary"}" href="#/faculty">${fixed ? "Resubmit" : "Fix and resubmit"}</a>
      </div>`);
    }
    $("globalNotice").innerHTML = notices.join("");
  }

  function officerComment(note) {
    return `<bdi class="officer-comment" dir="auto">${esc(note)}</bdi>`;
  }

  function correctionNote(raw) {
    if (!raw) return "";
    const labels = ["UNT results", ...view.documents.flatMap((item) => [item.name, item.document?.doc_type])];
    const label = labels.filter(Boolean).sort((a, b) => b.length - a.length).find((name) => raw.startsWith(name + ": "));
    return label
      ? `<strong>${esc(label)}:</strong> ${officerComment(raw.slice(label.length + 2))}`
      : officerComment(raw);
  }

  function renderRoute(key) {
    if (!view) return;
    const renderers = { overview, documents, unt, faculty, deadlines, notificationsView, dorm, help };
    (renderers[key === "notifications" ? "notificationsView" : key] || overview)();
  }

  /* ---------------- Overview ---------------- */
  // Only the application progress: a greeting with the overall percentage and the progress checklist.
  function overview() {
    const a = view.application;
    const p = view.progress.percent;
    const items = view.progress.items;
    const doneCount = items.filter((i) => i.done).length;
    $("overviewBox").innerHTML = `
      <section class="welcome">
        <div>
          <p class="eyebrow" style="color:rgba(255,255,255,.75)">Suleyman Demirel University · admission ${esc(a.admission_year)}</p>
          <h2>Hello, ${esc(view.applicant.first_name || view.applicant.display_name)}!</h2>
          ${a.locked ? "" : "<p>Complete the steps below to submit your application.</p>"}
          <div class="meta"><span>Application <b>${esc(a.number)}</b></span><span>Status <b>${esc(a.status_label)}</b></span>${view.program ? `<span>Program <b>${esc(view.program.code)} ${esc(view.program.name)}</b></span>` : ""}</div>
        </div>
        <div class="progress-ring" style="--p:${p}" role="img" aria-label="Application ${p}% complete"><span>${p}%</span></div>
      </section>
      <section class="card progress-card"><div class="card-header"><h3>Progress</h3><span class="muted small">${doneCount} of ${items.length} steps done · ${p}% complete</span></div><div class="card-body">
        <ol class="progress-steps">${items
          .map((i) => {
            const state = i.done ? "done" : i.partial ? "partial" : "";
            const label = `<span class="check-text">${esc(i.label)}${i.by_office ? '<small>by the admissions office</small>' : ""}</span>`;
            const icon = `<span class="check-icon" aria-hidden="true">${i.done ? "✓" : i.partial ? "…" : ""}</span>`;
            return i.done || i.by_office
              ? `<li class="${state}">${icon}${label}<span class="sr-only">${i.done ? "Done" : "Not done yet"}</span></li>`
              : `<li class="${state} open"><a href="${esc(i.link)}">${icon}${label}<span class="go" aria-hidden="true">→</span></a></li>`;
          })
          .join("")}</ol>
      </div></section>`;
  }

  /* ---------------- Documents ---------------- */
  // A compact grid of document tiles that fits on one screen. Choosing a file uploads it straight away.
  const ACCEPT = { pdf: ".pdf", jpg: ".jpg", jpeg: ".jpeg", png: ".png" };
  const DOC_ICON = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/></svg>';
  function documents() {
    const s = view.document_summary;
    const max = view.settings.max_upload_mb;
    const pct = s.requiredCount ? Math.round((s.uploadedCount / s.requiredCount) * 100) : 100;
    $("docsSummary").innerHTML = `
      <div class="docs-summary ${s.missing || s.needsCorrection ? "" : "complete"}">
        <div><strong>${s.uploadedCount} of ${s.requiredCount}</strong> required documents uploaded · ${s.approvedCount} approved${s.needsCorrection ? ` · <strong class="err">${s.needsCorrection} need a new file</strong>` : ""}</div>
        <div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="${s.requiredCount}" aria-valuenow="${s.uploadedCount}" aria-label="Required documents uploaded"><span style="width:${pct}%"></span></div>
        <div class="muted small">PDF, JPG or PNG · up to ${max} MB${view.settings.ai_check ? ' · <span title="Each file is checked by AI to see that it is the document you chose and that the name matches your profile. A clear match is approved at once; anything unclear goes to the admissions office.">checked instantly by AI</span>' : ""}</div>
      </div>
`;
    $("docsList").innerHTML = view.documents
      .map((item) => {
        const d = item.document;
        const cls = ["doc-card", item.status === "approved" ? "approved" : "", item.action_needed ? "needs-action" : "", item.status === "missing" ? "missing" : "", item.is_required ? "required" : ""].join(" ");
        const formats = (item.accepted_formats || "pdf,jpg,jpeg,png").split(",").map((f) => ACCEPT[f.trim()]).filter(Boolean).join(",");
        const note = d && d.reviewer_comment;
        return `<article class="${cls}" data-req="${item.requirement_id}" data-code="${esc(item.code || "")}">
          <div class="doc-head">
            <span class="doc-icon">${DOC_ICON}</span>
            <div class="doc-title"><h4 title="${esc(item.name)}">${esc(item.name)}</h4><div class="doc-sub">${docBadge(item.status, item.status_label)}<span class="small muted">${item.is_required ? "Required" : "Optional"}${item.legacy ? " · older upload" : ""}</span>${d && d.ai_check && !["off", "skipped", "error"].includes(d.ai_check.status) ? UI.aiBadge(d.ai_check) : ""}</div></div>
          </div>
          ${note ? `<div class="reviewer-note" title="${esc(note)}"><span><strong>Admissions office:</strong> ${officerComment(note)}</span></div>` : `<p class="doc-desc small muted" title="${esc(item.description || "")}">${esc(item.description || "")}</p>`}
          <div class="doc-meta">${d ? `<span class="doc-file" title="${esc(d.file_name)}">${esc(d.file_name)}</span><span>${fmtSize(d.size_bytes)} · ${fmtDateTime(d.uploaded_at)}${d.version > 1 ? ` · v${d.version}` : ""}</span>` : `<span class="muted">No file uploaded yet</span>`}</div>
          <div class="doc-actions">
            ${item.can_upload ? `<button class="btn small" type="button" data-pick="${item.requirement_id}">${d ? "Replace file" : "Upload"}</button>` : ""}
            ${d ? `<button class="btn secondary small" type="button" data-open="${d.id}">View</button>` : ""}
            ${item.versions > 1 && d ? `<button class="btn ghost small" type="button" data-history="${d.id}">History</button>` : ""}
            ${item.can_delete && d ? `<button class="btn ghost small" type="button" data-delete="${d.id}">Delete</button>` : ""}
          </div>
          ${item.can_upload ? `<form class="upload-zone" data-upload="${item.requirement_id}" novalidate>
              <label class="sr-only" for="file-${item.requirement_id}">File for ${esc(item.name)}</label>
              <input class="sr-only" id="file-${item.requirement_id}" type="file" name="file" accept="${formats}" tabindex="-1">
              <div class="upload-progress" hidden><div></div></div>
              <div class="field-message err" role="alert" hidden></div>
            </form>` : ""}
        </article>`;
      })
      .join("");
    if (justUploaded) {
      const zone = $("docsList").querySelector(`[data-upload="${justUploaded}"]`);
      justUploaded = null;
      if (zone && window.SiteMotion) SiteMotion.checkMark(zone.closest(".doc-card"));
    }
  }
  $("docsList").addEventListener("click", async (event) => {
    const pick = event.target.closest("[data-pick]");
    if (pick) {
      const input = $(`file-${pick.dataset.pick}`);
      input.value = "";
      return input.click();
    }
    const open = event.target.closest("[data-open]");
    if (open) return UI.openProtectedFile(`/api/documents/${open.dataset.open}/file`);
    const hist = event.target.closest("[data-history]");
    if (hist) return showDocHistory(hist.dataset.history);
    const del = event.target.closest("[data-delete]");
    if (del) {
      if (!(await UI.confirmDialog("Delete this file?", "The file will be removed and you can upload another one.", "Delete", true))) return;
      try {
        await api(`/documents/${del.dataset.delete}`, { method: "DELETE" });
        showToast("File deleted.", "success");
        load();
      } catch (error) {
        showToast(error.message, "error");
      }
    }
  });
  // The file picker starts the upload as soon as a file is chosen.
  $("docsList").addEventListener("change", (event) => {
    const form = event.target.closest("[data-upload]");
    if (form && event.target.files && event.target.files.length) upload(form);
  });
  $("docsList").addEventListener("submit", (event) => {
    const form = event.target.closest("[data-upload]");
    if (!form) return;
    event.preventDefault();
    upload(form);
  });

  let justUploaded = null; // requirement whose card shows the check mark after the next render
  function upload(form, { override = false } = {}) {
    const input = form.querySelector("input[type=file]");
    const msg = form.querySelector(".field-message");
    const bar = form.querySelector(".upload-progress");
    const card = form.closest(".doc-card");
    const button = card.querySelector("[data-pick]");
    msg.hidden = true;
    const file = input.files[0];
    const fail = (text) => {
      msg.textContent = text;
      msg.hidden = false;
      msg.style.visibility = "visible";
      card.classList.add("has-error");
    };
    card.classList.remove("has-error");
    if (!file) return fail("Choose a file first.");
    if (!/\.(pdf|jpe?g|png)$/i.test(file.name)) return fail("Only PDF, JPG, JPEG and PNG files are accepted.");
    if (file.size > view.settings.max_upload_mb * 1024 * 1024) return fail(`The file is larger than ${view.settings.max_upload_mb} MB.`);
    if (file.size === 0) return fail("The file is empty.");
    // Instant check in the browser for pictures that are too small to read (the server checks again).
    if (!override && /^image\/(jpeg|png)$/.test(file.type) && window.createImageBitmap && !form.dataset.sized) {
      const min = card.dataset.code === "photo" ? 200 : 400;
      createImageBitmap(file)
        .then((bmp) => {
          const small = Math.min(bmp.width, bmp.height) < min;
          const text = `The picture is too small to read (${bmp.width}×${bmp.height} pixels). Upload the original photo or scan, at least ${min} pixels on the shorter side.`;
          bmp.close();
          if (small) return fail(text);
          form.dataset.sized = "1";
          upload(form, { override });
        })
        .catch(() => fail("The picture could not be read. Take or export the photo again and upload the new file."));
      return;
    }
    delete form.dataset.sized;
    const data = new FormData();
    data.append("requirement_id", form.dataset.upload);
    if (override) data.append("ai_override", "1");
    data.append("file", file);
    // XMLHttpRequest is used for the upload progress bar.
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/documents/upload");
    xhr.setRequestHeader("Authorization", "Bearer " + getToken());
    bar.hidden = false;
    card.classList.add("uploading");
    if (button) { button.disabled = true; button.textContent = "Uploading…"; }
    const done = () => {
      card.classList.remove("uploading", "ai-checking");
      bar.hidden = true;
      if (button) { button.disabled = false; button.textContent = card.querySelector("[data-open]") ? "Replace file" : "Upload"; }
    };
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) bar.firstElementChild.style.width = `${Math.round((e.loaded / e.total) * 100)}%`;
    };
    // Once the file is sent, the server may still be asking the AI about it.
    xhr.upload.onload = () => {
      if (view.settings.ai_check && !override && button) {
        button.textContent = "Checking the document…";
        card.classList.add("ai-checking");
      }
    };
    xhr.onload = async () => {
      done();
      let res = {};
      try {
        res = JSON.parse(xhr.responseText);
      } catch {
        /* non-JSON error */
      }
      if (xhr.status === 401) {
        clearSession();
        location.replace("/login.html?expired=1");
        return;
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        const warned = res.ai_check && res.ai_check.overridden;
        showToast(res.message || "File uploaded.", warned ? "info" : "success");
        if (!warned) justUploaded = form.dataset.upload;
        load();
      } else if (xhr.status === 422 && res.code === "AI_CHECK_FAILED") {
        const ai = res.ai || {};
        const choice = await openModal({
          title: res.error,
          message: [ai.detected ? `It looks like: ${ai.detected}.` : "", ai.reason || "", "",
            "Choose the right file, or upload this one anyway: the admissions office will see the warning and check it."].filter((line, i) => line || i === 2).join("\n"),
          confirmLabel: "Upload anyway",
          cancelLabel: "Choose another file",
        });
        if (choice) upload(form, { override: true });
        else {
          input.value = "";
          input.click();
        }
      } else fail(res.error || "Upload failed. Please try again.");
    };
    xhr.onerror = () => {
      done();
      fail("Network error. Please check your connection and try again.");
    };
    xhr.send(data);
  }

  async function showDocHistory(id) {
    try {
      const h = await api(`/documents/${id}/history`);
      const rows = h.versions
        .map((v) => `<tr><td data-label="Version">${v.version}${v.is_current ? " (current)" : ""}</td><td data-label="File">${esc(v.file_name)}</td><td data-label="Status">${docBadge(v.status, v.status)}</td><td data-label="Uploaded">${fmtDateTime(v.uploaded_at)}</td><td data-label="Comment">${esc(v.reviewer_comment || "")}</td></tr>`)
        .join("");
      const reviews = h.reviews.map((r) => `<li><div><strong>${esc(r.action.replace(/_/g, " "))}</strong> <span class="muted small">${esc(r.actor_role === "applicant" ? "You" : "Admissions office")}</span></div><div class="when">${fmtDateTime(r.created_at)}</div>${r.comment ? `<div class="note">${esc(r.comment)}</div>` : ""}</li>`).join("");
      UI.infoModal("Document history", `<div class="table-wrap"><table class="data-table responsive"><thead><tr><th>Version</th><th>File</th><th>Status</th><th>Uploaded</th><th>Comment</th></tr></thead><tbody>${rows}</tbody></table></div>${reviews ? `<h4 style="margin:16px 0 8px">Review log</h4><ol class="timeline">${reviews}</ol>` : ""}`);
    } catch (error) {
      showToast(error.message, "error");
    }
  }

  /* ---------------- UNT ---------------- */
  async function unt() {
    const box = $("untBox");
    const s = view.document_summary;
    if (view.settings.require_documents_before_unt && s.missing > 0) {
      const saved = view.unt ? `<p style="margin-top:12px">Saved result: <strong><span data-count-up>${esc(view.unt.total_score)}</span> points</strong>${view.unt.subject1_name ? ` · ${esc(view.unt.subject1_name)} + ${esc(view.unt.subject2_name)}` : " · profile subjects not entered yet"} ${untBadge(view.unt.status, view.unt.status_label)}</p>` : "";
      box.innerHTML = `<div class="banner info-banner">Upload all required documents first (${s.missing} missing), then enter or complete your UNT results. <a href="#/documents">Go to documents</a></div>${saved}`;
      return;
    }
    if (!untOptions) {
      box.innerHTML = UI.loading();
      try {
        untOptions = await api("/me/unt-options");
      } catch (error) {
        box.innerHTML = UI.errorBox(error.message);
        return;
      }
    }
    const u = view.unt || {};
    const locked = !view.application.editable;
    const subjectOptions = (selected, list) => `<option value="">Choose…</option>${list.map((x) => `<option value="${x.id}"${String(x.id) === String(selected ?? "") ? " selected" : ""}>${esc(x.name)}</option>`).join("")}`;
    const firsts = untOptions.subjects.filter((x) => untOptions.combinations.some((c) => c.subject1_id === x.id));
    box.innerHTML = `
      ${u.status ? `<div class="banner ${u.status === "verified" ? "success-banner" : u.status === "needs_review" ? "error-banner" : "info-banner"}">Status: ${esc(u.status_label)}${u.reviewer_comment ? ` · Admissions office: ${officerComment(u.reviewer_comment)}` : ""}${u.legacy_import ? " · Your score was imported from your old account. Please add your profile subjects." : ""}</div>` : ""}
      <form class="card" id="untForm" novalidate><div class="card-body">
        ${certFill(locked)}
        <div class="banner error-banner" data-error-summary hidden></div>
        <fieldset ${locked ? "disabled" : ""} style="border:0;padding:0;margin:0">
        <div class="form-grid three">
          <div class="field"><label for="untTotal">Total UNT score<span class="required-mark">*</span></label><input id="untTotal" name="total_score" type="text" inputmode="numeric" autocomplete="off" placeholder="Enter your UNT score" aria-describedby="untTotalHint" value="${esc(u.total_score ?? "")}"><span class="field-hint" id="untTotalHint">Enter a score from 0 to ${untOptions.max_total}.</span><div class="field-message" hidden></div></div>
          <div class="field"><label for="untS1">Profile subject 1<span class="required-mark">*</span></label><select id="untS1" name="subject1_id">${subjectOptions(u.subject1_id, firsts)}</select><div class="field-message" hidden></div></div>
          <div class="field"><label for="untS2">Profile subject 2<span class="required-mark">*</span></label><select id="untS2" name="subject2_id"></select><div class="field-message" hidden></div></div>
        </div>
        <div class="form-grid">
          <div class="field"><label for="untCert">Certificate number</label><input id="untCert" name="certificate_number" type="text" inputmode="numeric" autocomplete="off" placeholder="9 digits, e.g. 061002553" value="${esc(u.certificate_number ?? "")}"><div class="field-message" hidden></div></div>
          <div class="field"><label for="untYear">Test year</label><input id="untYear" name="test_year" type="text" value="${esc(untOptions.test_year)}" readonly aria-readonly="true" aria-describedby="untYearHint"><span class="field-hint" id="untYearHint">Only ${esc(untOptions.test_year)} UNT results are accepted.</span><div class="field-message" hidden></div></div>
        </div>
        ${u.test_year && Number(u.test_year) !== Number(untOptions.test_year) ? `<div class="banner warning-banner">Your saved result lists test year ${esc(u.test_year)}. Only ${esc(untOptions.test_year)} UNT results are accepted, so please check your score and certificate and save them again.</div>` : ""}
        </fieldset>
        ${locked ? "" : '<button class="btn" type="submit">Save UNT results</button>'}
      </div></form>`;
    const s1 = $("untS1");
    const s2 = $("untS2");
    const fillSecond = () => {
      const allowed = untOptions.combinations.filter((c) => String(c.subject1_id) === s1.value).map((c) => c.subject2_id);
      const list = untOptions.subjects.filter((x) => allowed.includes(x.id));
      const keep = s2.value || u.subject2_id;
      s2.innerHTML = subjectOptions(list.some((x) => String(x.id) === String(keep)) ? keep : "", list);
      s2.disabled = !s1.value;
    };
    s1.onchange = fillSecond;
    fillSecond();
    const form = $("untForm");
    const readBtn = $("certRead");
    if (readBtn) readBtn.onclick = () => readCertificate(readBtn, fillSecond);
    form.onsubmit = async (event) => {
      event.preventDefault();
      form.querySelectorAll(".field-message").forEach((m) => (m.hidden = true));
      const body = Object.fromEntries(new FormData(form));
      const errors = {};
      body.total_score = String(body.total_score ?? "").trim();
      body.certificate_number = String(body.certificate_number ?? "").trim();
      if (body.total_score === "") errors.total_score = "Total UNT score is required";
      else if (!/^\d{1,3}$/.test(body.total_score)) errors.total_score = `Enter the score as a whole number from 0 to ${untOptions.max_total}, using digits only`;
      else if (Number(body.total_score) > untOptions.max_total) errors.total_score = `The total UNT score cannot be higher than ${untOptions.max_total}`;
      if (body.certificate_number && !/^\d{9}$/.test(body.certificate_number)) errors.certificate_number = "The certificate number must be exactly 9 digits (no letters, spaces or punctuation)";
      body.test_year = String(untOptions.test_year);
      if (!body.subject1_id) errors.subject1_id = "Choose profile subject 1";
      if (!body.subject2_id) errors.subject2_id = "Choose profile subject 2";
      else if (body.subject1_id === body.subject2_id) errors.subject2_id = "Choose two different subjects";
      if (Object.keys(errors).length) return showFieldErrors(form, errors);
      const subjectsChange = view.unt && view.unt.subject1_id && (view.unt.subject1_id !== Number(body.subject1_id) || view.unt.subject2_id !== Number(body.subject2_id));
      if (subjectsChange && (view.faculty || view.program)) {
        const ok = await openModal({
          title: "Change your profile subjects?",
          message: `Programs depend on the subject pair, so your faculty${view.program ? " and program" : ""} choice will be cleared and you will choose again.${view.application.under_review ? " Your application will also be taken back from review and you will need to submit it again." : ""}`,
          confirmLabel: "Change subjects",
        });
        if (!ok) return;
      } else if (!(await confirmChange("UNT results"))) return;
      await busy(form.querySelector("button[type=submit]"), async () => {
        try {
          const res = await api("/me/unt", { method: "PUT", body: JSON.stringify(body) });
          if (res.choice_reset) reopenedToast(res, "UNT results saved. Your subjects changed, so choose your faculty and program again.");
          else if (res.program_cleared) showToast("UNT results saved. Your program no longer matches the new subjects, so please choose again.", "info");
          else reopenedToast(res, res.unchanged ? "Nothing changed." : "UNT results saved.");
          apply(res);
          if (!view.faculty && !res.choice_reset) location.hash = "#/faculty"; // after a subject change stay here: the step turns grey
        } catch (error) {
          if (error.errors && Object.keys(error.errors).length) showFieldErrors(form, error.errors, error.message);
          else showError(error);
        }
      });
    };
  }

  // "Fill from certificate": the uploaded UNT certificate is read (PDF text, or the local Ollama vision model
  // for a photo) and the values are put into the form. Nothing is saved until the applicant presses Save.
  const untCertificate = () => (view.documents || []).find((i) => i.code === "unt_certificate" && i.document);
  function certFill(locked) {
    if (locked) return "";
    const cert = untCertificate();
    const canRead = cert && (view.settings.ai_check || cert.document.mime_type === "application/pdf");
    if (!canRead) return "";
    return `<div class="cert-fill" id="certFill">
      <span class="cert-fill-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/></svg></span>
      <div class="cert-fill-text"><strong>Fill in from your UNT certificate</strong><span class="muted small" id="certFillNote">We read ${esc(cert.document.file_name)} and put the score and subjects below. Check them, then save.</span></div>
      <button class="btn secondary small" type="button" id="certRead">Read certificate</button>
    </div>`;
  }
  async function readCertificate(button, fillSecond) {
    const note = $("certFillNote");
    const form = $("untForm");
    const label = button.textContent;
    button.disabled = true;
    button.innerHTML = '<span class="spinner" aria-hidden="true"></span> Reading…';
    note.textContent = "Reading the certificate. A photo can take up to a minute.";
    try {
      const r = await api("/me/unt/from-certificate", { method: "POST" });
      const set = (name, value) => {
        if (value === null || value === undefined) return;
        const el = form.elements[name];
        el.value = String(value);
        el.closest(".field").classList.add("filled-by-ai");
      };
      set("total_score", r.total_score);
      set("subject1_id", r.subject1_id);
      fillSecond();
      set("subject2_id", r.subject2_id);
      set("certificate_number", r.certificate_number);
      $("certFill").classList.add(r.warnings && r.warnings.length ? "warn" : "done");
      note.textContent = r.warnings && r.warnings.length ? `Filled in. ${r.warnings.join(" ")}` : "Filled in from your certificate. Check the values, then press Save.";
      button.textContent = "Read again";
    } catch (error) {
      $("certFill").classList.add("warn");
      note.textContent = error.message;
      button.textContent = label;
    } finally {
      button.disabled = false;
    }
  }

  function showFieldErrors(form, errors, summaryText) {
    const summary = form.querySelector("[data-error-summary]");
    for (const [name, text] of Object.entries(errors)) {
      const el = form.elements[name];
      if (!el) continue;
      const msg = el.closest(".field").querySelector(".field-message");
      msg.textContent = text;
      msg.hidden = false;
      msg.style.visibility = "visible";
      el.setAttribute("aria-invalid", "true");
    }
    if (summary) {
      summary.textContent = summaryText || "Please fix the highlighted fields.";
      summary.hidden = false;
    }
    const first = Object.keys(errors).map((n) => form.elements[n]).find(Boolean);
    if (first) first.focus();
  }

  /* ---------------- Faculty & program ---------------- */
  // Faculties stay on the page; "Choose" opens that faculty's programs in a window in front of them.
  // Each faculty's picture comes from Admin -> Faculties (f.image); a faculty without one shows its code.
  let faculties = null;
  async function faculty() {
    const list = $("facultyList");
    const needUnt = !(view.unt && view.unt.complete);
    $("facultyNotice").innerHTML = needUnt ? `<div class="banner info-banner">Enter your UNT results first, so we can show which programs accept your subjects. <a href="#/unt">Enter UNT results</a></div>` : "";
    applyBar();
    list.innerHTML = UI.loading();
    try {
      faculties = await api("/faculties");
    } catch (error) {
      list.innerHTML = UI.errorBox(error.message);
      return;
    }
    // No program at all accepts the saved subject pair: say so, instead of only greying every faculty out.
    if (!needUnt && !view.program && faculties.length && faculties.every((f) => !f.available_count)) {
      const pair = view.unt.subject1_name ? `${view.unt.subject1_name} + ${view.unt.subject2_name}` : "your profile subjects";
      $("facultyNotice").innerHTML = `<div class="banner warning-banner">No SDU program accepts ${esc(pair)}. <a href="#/unt">Change your profile subjects</a></div>`;
    }
    list.innerHTML = faculties
      .map((f) => {
        const img = f.image || "";
        const selected = view.faculty && view.faculty.id === f.id && view.program;
        // Once a program is chosen, the other faculties are locked until the choice is removed.
        // No program of this faculty accepts the applicant's subjects: it cannot be chosen at all.
        const noMatch = !needUnt && !f.available_count;
        const locked = Boolean(!needUnt && ((view.program && !selected) || noMatch));
        const label = needUnt ? "View programs" : selected ? "Change program" : "Choose";
        return `<article class="faculty-card ${selected ? "selected" : ""} ${locked ? "locked" : ""} ${img ? "with-badge" : ""}" ${locked ? `aria-disabled="true" title="${noMatch ? "None of its programs accept your UNT subjects" : "Remove your current program to choose another faculty"}"` : ""}>
        ${img ? `<img class="faculty-badge" src="${esc(img)}" alt="" width="160" height="160" loading="lazy">` : ""}
        <div class="faculty-info">
          <div class="cluster">${img ? "" : `<span class="faculty-code">${esc(f.code)}</span>`}<h3>${esc(f.name)}</h3></div>
          <div class="faculty-foot"><span>${selected ? '<span class="badge badge-approved">Selected</span> ' : ""}${f.program_count} programs</span>
            <button class="btn small ${selected || needUnt || locked ? "secondary" : ""}" type="button" data-faculty="${f.id}" ${locked ? "disabled" : ""}>${label}</button></div>
        </div>
      </article>`;
      })
      .join("");
  }
  $("facultyList").addEventListener("click", (event) => {
    const b = event.target.closest("[data-faculty]");
    if (b) openProgramWindow(Number(b.dataset.faculty));
  });
  $("applyBar").addEventListener("click", async (event) => {
    const b = event.target.closest("#programRemove");
    if (!b) return;
    const ok = view.application.under_review
      ? await confirmChange("program")
      : await openModal({ title: "Remove your program?", message: "Your faculty and program choice will be cleared. You can choose again at any time before the decision.", confirmLabel: "Remove", danger: true });
    if (!ok) return;
    await busy(b, async () => {
      try {
        const res = await api("/me/program", { method: "DELETE" });
        view = await api("/me");
        renderChrome();
        reopenedToast(res, "Program removed. Choose another one when you are ready.");
        faculty();
      } catch (error) {
        showError(error);
      }
    });
  });

  // Thresholds a card can show: this year's once verified, otherwise the latest published ones.
  function cardThresholds(p) {
    if (p.outlook && (p.outlook.grant_min_score != null || p.outlook.paid_min_score != null)) return p.outlook;
    const r = p.rule || {};
    if (r.data_status === "verified") return { grant_min_score: r.grant_available === 0 ? null : r.grant_min_score, paid_min_score: r.paid_available === false ? null : r.paid_min_score, year: r.admission_year };
    const h = p.latest_published;
    if (h && (h.grant_min_score != null || h.paid_min_score != null)) return { grant_min_score: h.grant_min_score, paid_min_score: h.paid_min_score, year: h.year };
    return null;
  }

  // One program as a selectable row: name, code, subject pair (only while UNT results are missing),
  // the Grant / Paid badge and the thresholds it is based on.
  function programRow(p, canChoose) {
    const current = view.program && view.program.id === p.id;
    const o = p.outlook;
    const t = cardThresholds(p);
    const kind = o ? OUTLOOK_CLASS[o.kind] || "unknown" : "unknown";
    const scores = t
      ? [t.grant_min_score != null ? `Grant ${esc(t.grant_min_score)}+` : "", t.paid_min_score != null ? `Paid ${esc(t.paid_min_score)}+` : ""].filter(Boolean).join("<br>")
      : "Thresholds not published yet";
    const combo = view.unt && view.unt.complete ? "" : p.combinations.length ? esc(p.combinations.join(", ")) : "";
    const tag = canChoose ? "button" : "div";
    return `<${tag} ${canChoose ? `type="button" role="radio" aria-checked="${current}" data-pick="${p.id}"` : ""} class="pw-row ${current ? "current" : ""}" title="${esc(p.name)}">
      ${canChoose ? '<span class="pw-radio" aria-hidden="true"></span>' : ""}
      <span class="pw-main"><span class="pw-name">${esc(p.name)}</span><span class="pw-meta"><span class="pw-code">${esc(p.code)}</span>${combo ? ` · ${combo}` : ""}${current ? ' · <span class="pw-current">Your program</span>' : ""}</span></span>
      <span class="pw-side">${o && o.kind !== "unknown" ? `<span class="pc-pill ${kind}">${esc(o.label)}</span>` : ""}<span class="pw-scores">${scores}</span></span>
    </${tag}>`;
  }

  const FACULTY_TONE = { BS: "bs", ENS: "ens", EH: "eh", LSS: "lss" };
  // The programs of one faculty in a two-part window: the faculty on the left, the programs on the right with one
  // Choose button. Closes with ×, Cancel, Esc or a click outside. Only the programs the applicant can choose are
  // listed (all of them, without choosing, while UNT results are missing).
  async function openProgramWindow(facultyId) {
    const f = (faculties || []).find((x) => x.id === facultyId);
    if (!f) return;
    const needUnt = !(view.unt && view.unt.complete);
    const canChoose = !needUnt && view.application.editable;
    const img = f.image || "";
    const backdrop = document.createElement("div");
    backdrop.className = "modal-backdrop program-window-backdrop";
    backdrop.innerHTML = `<section class="modal program-window pw2 tone-${FACULTY_TONE[f.code] || "default"}" role="dialog" aria-modal="true" aria-labelledby="pwTitle">
      <aside class="pw-aside">
        ${img ? `<img class="pw-emblem" src="${esc(img)}" alt="" width="120" height="120">` : `<span class="pw-emblem faculty-code">${esc(f.code)}</span>`}
        <h2 id="pwTitle">${esc(f.name)}</h2>
        ${f.description ? `<p class="pw-desc">${esc(f.description)}</p>` : ""}
        <div class="pw-stats" id="pwStats"></div>
      </aside>
      <div class="pw-content">
        <div class="pw-head"><h3>${needUnt ? "Programs" : "Choose your program"}</h3><button class="modal-close" type="button" aria-label="Close" data-pw-close>&times;</button></div>
        ${needUnt ? '<div class="banner info-banner pw-banner">To choose a program, enter your UNT results first. <a href="#/unt" data-pw-close>Enter UNT results</a></div>' : !view.application.editable ? '<div class="banner info-banner pw-banner">A decision has been made on your application, so the program can no longer be changed.</div>' : ""}
        <div class="pw-list" id="pwList" role="${canChoose ? "radiogroup" : "list"}" aria-labelledby="pwTitle">${UI.loading()}</div>
        ${canChoose ? `<div class="pw-foot"><span class="muted small" id="pwHint">Select a program</span><button class="btn secondary" type="button" data-pw-close>Cancel</button><button class="btn" type="button" id="pwChoose" disabled>Choose program</button></div>` : ""}
      </div>
    </section>`;
    document.body.appendChild(backdrop);
    document.body.classList.add("modal-open");
    const previousFocus = document.activeElement;
    const modal = backdrop.querySelector(".program-window");
    const close = () => {
      backdrop.remove();
      document.body.classList.remove("modal-open");
      if (previousFocus && document.contains(previousFocus)) previousFocus.focus();
    };
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop || e.target.closest("[data-pw-close]")) close();
    });
    backdrop.addEventListener("keydown", (e) => {
      if (e.key === "Escape") return close();
      if (e.key !== "Tab") return;
      const items = [...modal.querySelectorAll("button, input, [href]")].filter((el) => !el.disabled && el.offsetParent !== null);
      if (e.shiftKey && document.activeElement === items[0]) { e.preventDefault(); items.at(-1).focus(); }
      else if (!e.shiftKey && document.activeElement === items.at(-1)) { e.preventDefault(); items[0].focus(); }
    });
    modal.setAttribute("tabindex", "-1");
    modal.focus({ preventScroll: true });

    let rows = [];
    try {
      rows = await api(`/programs?faculty_id=${facultyId}&show=all&sort=code`);
    } catch (error) {
      backdrop.querySelector("#pwList").innerHTML = UI.errorBox(error.message);
      return;
    }
    const list = needUnt ? rows : rows.filter((p) => p.available);
    const stat = (value, label) => `<div class="pw-stat"><strong>${value}</strong><span>${label}</span></div>`;
    backdrop.querySelector("#pwStats").innerHTML = needUnt
      ? stat(rows.length, "programs")
      : stat(esc(view.unt.total_score), "your UNT score") + stat(`${list.length}<small>/${rows.length}</small>`, "programs fit your subjects") +
        (view.unt.subject1_name ? `<p class="pw-subjects">${esc(view.unt.subject1_name)} + ${esc(view.unt.subject2_name)}</p>` : "");
    const box = backdrop.querySelector("#pwList");
    box.classList.toggle("two-col", list.length > 6);
    box.innerHTML = list.length
      ? list.map((p) => programRow(p, canChoose)).join("")
      : UI.empty(`None of this faculty's programs accept your subject pair. Try another faculty.`);
    if (!canChoose) return;

    const chooseBtn = backdrop.querySelector("#pwChoose");
    const hint = backdrop.querySelector("#pwHint");
    let picked = null;
    const pick = (id) => {
      picked = id;
      box.querySelectorAll("[data-pick]").forEach((r) => r.setAttribute("aria-checked", String(Number(r.dataset.pick) === id)));
      const p = list.find((x) => x.id === id);
      const same = view.program && view.program.id === id;
      chooseBtn.disabled = !p || same;
      hint.textContent = !p ? "Select a program" : same ? "This is already your program" : `${p.code} ${p.name}`;
    };
    if (view.program && list.some((p) => p.id === view.program.id)) pick(view.program.id);
    box.addEventListener("click", (e) => {
      const r = e.target.closest("[data-pick]");
      if (r) pick(Number(r.dataset.pick));
    });
    box.addEventListener("dblclick", (e) => {
      if (e.target.closest("[data-pick]") && !chooseBtn.disabled) chooseBtn.click();
    });
    chooseBtn.addEventListener("click", async () => {
      if (!picked || !(await confirmChange("program"))) return;
      await busy(chooseBtn, async () => {
        try {
          const res = await api("/me/program", { method: "PUT", body: JSON.stringify({ program_id: picked }) });
          view = res.view;
          close();
          renderChrome();
          reopenedToast(res, `Program selected: ${view.program.code} ${view.program.name}.`);
          faculty();
        } catch (error) {
          showToast(error.data && error.data.reasons ? `${error.message} ${error.data.reasons.join(" ")}` : error.message, "error");
        }
      });
    });
  }

  const OUTLOOK_CLASS = { grant: "grant", paid: "paid", below: "below", not_eligible: "below", unknown: "unknown" };

  /* ---------------- Application: submit & track ---------------- */
  /* ---------------- Submit (on the Faculty & program page) ---------------- */
  // One bar above the faculties: the chosen program, the application status and the one action that
  // fits now (Submit, the list of what is still missing, or the decision). The full summary is print-only.
  // The "steps before you submit" list closes on a click outside it or on Esc.
  document.addEventListener("click", (e) => document.querySelectorAll(".ab-todo[open]").forEach((d) => { if (!d.contains(e.target)) d.open = false; }));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") document.querySelectorAll(".ab-todo[open]").forEach((d) => (d.open = false)); });
  const FUNDING = { grant: "State grant", paid: "Paid study" };
  /* ---------------- US13: check another score or program ----------------
     A sandbox: the score and program typed here are compared with the program's thresholds by
     GET /eligibility/check, which reads only. The saved UNT results and program never change. */
  let whatIfPrograms = null;
  // Only the cases with nothing to draw on the scale get a sentence; grant / paid / below are shown by the pill and scale.
  function whatIfText(o) {
    if (o.kind === "not_eligible") return "This program does not accept your pair of profile subjects.";
    if (o.kind === "unknown") return "Thresholds for this program have not been published yet.";
    return "";
  }
  async function openWhatIf() {
    const saved = view.unt && view.unt.total_score != null ? view.unt.total_score : "";
    const html = `<form class="whatif" id="whatIfForm" novalidate>
        <p class="muted small whatif-lead">Try a different UNT score or program and see whether it meets the grant or paid-study threshold. <strong>Your saved results and choice stay unchanged.</strong></p>
        <div class="whatif-fields">
          <div class="field"><label for="wiScore">UNT score</label><input id="wiScore" name="score" type="number" inputmode="numeric" min="0" max="140" step="1" value="${esc(saved)}" placeholder="0–140"></div>
          <div class="field"><label for="wiProgram">Program</label><select id="wiProgram" name="program_id"><option value="">Loading…</option></select></div>
          <div class="whatif-range"><span>0</span><input type="range" min="0" max="140" step="1" value="${esc(saved || 70)}" id="wiRange" aria-label="UNT score slider"><span>140</span></div>
        </div>
        <div class="whatif-result" id="wiResult" aria-live="polite"></div>
      </form>`;
    const done = UI.infoModal("Try another score", html, { wide: false });
    const box = document.querySelector(".modal-backdrop:last-of-type");
    const score = box.querySelector("#wiScore"), range = box.querySelector("#wiRange"), select = box.querySelector("#wiProgram"), out = box.querySelector("#wiResult");
    try {
      whatIfPrograms ||= await api("/programs?show=all&sort=code");
    } catch (error) {
      out.innerHTML = UI.errorBox(error.message);
      return done;
    }
    const groups = {};
    whatIfPrograms.forEach((p) => (groups[p.faculty_name] ||= []).push(p));
    select.innerHTML = Object.entries(groups).map(([f, list]) => `<optgroup label="${esc(f)}">${list.map((p) => `<option value="${p.id}">${esc(p.code)} ${esc(p.name)}${p.available ? "" : " (other subjects)"}</option>`).join("")}</optgroup>`).join("");
    select.value = String(view.program ? view.program.id : (whatIfPrograms.find((p) => p.available) || whatIfPrograms[0] || {}).id || "");
    let timer, seq = 0;
    const run = () => {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        const v = score.value.trim();
        if (!/^\d{1,3}$/.test(v) || Number(v) > 140) { out.innerHTML = `<div class="whatif-empty">Enter a whole score from 0 to 140.</div>`; return; }
        const mine = ++seq;
        try {
          const r = await api(`/eligibility/check?program_id=${encodeURIComponent(select.value)}&score=${v}`);
          if (mine !== seq) return;
          const o = r.outlook || { kind: "unknown", label: "Not known yet" };
          const th = (r.thresholds && r.thresholds.length ? r.thresholds : []).map((t) => ({ label: t.kind === "grant" ? "Grant" : "Paid", value: t.value, ok: t.meets }));
          if (!th.length && o.grant_min_score != null) th.push({ label: "Grant", value: o.grant_min_score, ok: Number(v) >= o.grant_min_score });
          if (th.length < 2 && o.paid_min_score != null) th.push({ label: "Paid", value: o.paid_min_score, ok: Number(v) >= o.paid_min_score });
          const bar = th.map((t) => `<span class="whatif-mark ${t.ok ? "ok" : ""}" style="left:${Math.min(100, (t.value / 140) * 100)}%"><i></i><em>${t.label} ${t.value}</em></span>`).join("");
          out.innerHTML = `<div class="whatif-verdict ${OUTLOOK_CLASS[o.kind] || "unknown"}"><span class="pc-pill ${OUTLOOK_CLASS[o.kind] || "unknown"}">${esc(o.label)}</span><strong>${esc(r.program.code)} ${esc(r.program.name)}</strong></div>
            <div class="whatif-scale" aria-hidden="true"><div class="whatif-fill" style="width:${(Number(v) / 140) * 100}%"></div>${bar}</div>
            ${whatIfText(o) ? `<p class="small">${esc(whatIfText(o))}</p>` : ""}`;
        } catch (error) {
          if (mine === seq) out.innerHTML = UI.errorBox(error.message);
        }
      }, 180);
    };
    score.addEventListener("input", () => { if (/^\d+$/.test(score.value)) range.value = score.value; run(); });
    range.addEventListener("input", () => { score.value = range.value; run(); });
    select.addEventListener("change", run);
    box.querySelector("form").addEventListener("submit", (e) => e.preventDefault());
    run();
    return done;
  }

  function applyBar() {
    const a = view.application;
    const decided = ["accepted", "rejected", "enrollment_completed"].includes(a.status);
    const canResubmit = a.status === "documents_correction" && a.correction_requested;
    const o = view.assessment.outlook;
    const choice = view.program
      ? `<div class="ab-value"><strong title="${esc(view.program.faculty_name)}">${esc(view.program.code)} ${esc(view.program.name)}</strong>${o && o.kind !== "unknown" ? `<span class="pc-pill ${OUTLOOK_CLASS[o.kind] || "unknown"}">${esc(o.label)}</span>` : ""}${a.editable ? '<button class="btn ghost small" type="button" id="programRemove">Remove</button>' : ""}</div>`
      : `<div class="ab-value muted">${view.unt && view.unt.complete ? "Not chosen yet. Pick a faculty below." : "Enter your UNT results first."}</div>`;
    const blockers = view.submission_blockers || [];
    let action;
    if (view.can_submit) {
      action = `<button class="btn" type="button" id="submitApp">${canResubmit ? "Resubmit application" : "Submit application"}</button>`;
    } else if (decided) {
      action = `<div class="ab-note">${esc(a.status_label)}${a.final_funding ? ` · ${esc(FUNDING[a.final_funding] || a.final_funding)}` : ""}</div>`;
    } else if (a.locked && !canResubmit) {
      action = `<div class="ab-note ok" ${a.under_review ? 'title="You can still change your data. Changing your UNT results, faculty or program takes the application back from review, and you submit it again."' : ""}><span aria-hidden="true">✓</span> Submitted${a.submitted_at ? ` ${esc(fmtDate(a.submitted_at))}` : ""}</div>`;
    } else {
      action = `<details class="ab-todo"><summary class="btn secondary">Submit · ${blockers.length} ${blockers.length === 1 ? "step" : "steps"} left</summary>
        <ul><li class="ab-todo-head">Before you can submit:</li>${blockers.map((b) => `<li>${esc(b)}</li>`).join("")}</ul></details>`;
    }
    $("applyBar").innerHTML = `
      <section class="apply-bar no-print">
        <div class="ab-cell ab-choice"><span class="ab-label">Your program</span>${choice}</div>
        <div class="ab-cell ab-status"><span class="ab-label">Status</span><div class="ab-value">${appBadge(a.status, a.status_label)}</div></div>
        <div class="ab-cell ab-action">${action}<button class="btn ghost small ab-whatif" type="button" id="whatIf" title="Check another score or program (nothing is saved)"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 7h8M8 11h.01M12 11h.01M16 11h.01M8 15h.01M12 15h.01M16 15v3M8 18h4"/></svg><span>What if?</span></button><button class="btn ghost small ab-print" type="button" id="printSummary" title="Print a summary of your application" aria-label="Print summary"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9V3h12v6M6 18H4a1 1 0 0 1-1-1v-6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v6a1 1 0 0 1-1 1h-2"/><rect x="6" y="14" width="12" height="7" rx="1"/></svg></button></div>
        ${decided && a.decision_comment ? `<div class="ab-extra">${officerComment(a.decision_comment)}</div>` : ""}
      </section>`;
    $("printSheet").innerHTML = `
      <h2>Application ${esc(a.number)}</h2>
      <dl class="kv">
        <dt>Applicant</dt><dd>${esc(view.applicant.display_name)} · IIN ${esc(view.applicant.iin)}</dd>
        <dt>Status</dt><dd>${esc(a.status_label)}</dd>
        <dt>Faculty</dt><dd>${esc(view.faculty ? view.faculty.name : "Not chosen")}</dd>
        <dt>Program</dt><dd>${view.program ? `${esc(view.program.code)} ${esc(view.program.name)}` : "Not chosen"}</dd>
        <dt>UNT</dt><dd>${view.unt ? `${esc(view.unt.total_score)} points${view.unt.subject1_name ? ` · ${esc(view.unt.subject1_name)} + ${esc(view.unt.subject2_name)}` : ""} · ${esc(view.unt.status_label || "")}` : "Not entered"}</dd>
        <dt>Documents</dt><dd>${view.document_summary.uploadedCount}/${view.document_summary.requiredCount} uploaded, ${view.document_summary.approvedCount} approved</dd>
        <dt>Assessment</dt><dd>${o ? esc(o.label) : esc(view.assessment.label)}</dd>
        ${a.submitted_at ? `<dt>Submitted</dt><dd>${fmtDateTime(a.submitted_at)}</dd>` : ""}
        ${decided ? `<dt>Decision</dt><dd>${esc(a.status_label)}${a.final_funding ? ` · ${esc(FUNDING[a.final_funding] || a.final_funding)}` : ""}</dd>` : ""}
      </dl>`;
    $("printSummary").onclick = () => window.print();
    $("whatIf").onclick = openWhatIf;
    const btn = $("submitApp");
    if (btn)
      btn.onclick = async () => {
        if (!(await UI.confirmDialog("Submit your application?", "The admissions office will review it. Until the decision you can still change your data, but changing your UNT results, faculty or program takes it back from review.", "Submit"))) return;
        await busy(btn, async () => {
          try {
            apply(await api("/me/submit", { method: "POST", body: "{}" }));
            showToast("Application submitted.", "success");
          } catch (error) {
            showError(error);
          }
        });
      };
  }

  /* ---------------- Deadlines ---------------- */
  // One deadline at a time, so the page never needs scrolling: a clickable timeline on top,
  // the selected deadline with a live countdown, and Previous / Next (also arrow keys and swipe).
  const CAL_ICON = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>';
  const fmtDay = (iso, withYear = true) => UI.parseStamp(iso).toLocaleDateString("en-GB", withYear ? { day: "numeric", month: "short", year: "numeric" } : { day: "numeric", month: "short" });
  // End of the due day in local time.
  const dueMoment = (d) => { const t = UI.parseStamp(d.due_date); t.setHours(23, 59, 59, 0); return t; };
  const icsText = (s) => String(s || "").replace(/\\/g, "\\\\").replace(/([,;])/g, "\\$1").replace(/\r?\n/g, " ");
  const plusDay = (iso) => { const t = UI.parseStamp(iso); t.setDate(t.getDate() + 1); return `${t.getFullYear()}${String(t.getMonth() + 1).padStart(2, "0")}${String(t.getDate()).padStart(2, "0")}`; };
  function downloadIcs(items, name) {
    const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
    const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//SDU Smart Enrollment//EN", "CALSCALE:GREGORIAN"];
    for (const d of items) {
      lines.push("BEGIN:VEVENT", `UID:sdu-deadline-${d.id}@sdu-smart-enrollment`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${d.due_date.replace(/-/g, "")}`, `DTEND;VALUE=DATE:${plusDay(d.due_date)}`,
        `SUMMARY:${icsText(`SDU: ${d.title}`)}`, `DESCRIPTION:${icsText(d.description)}`,
        "BEGIN:VALARM", "TRIGGER:-P3D", "ACTION:DISPLAY", `DESCRIPTION:${icsText(d.title)}`, "END:VALARM", "END:VEVENT");
    }
    lines.push("END:VCALENDAR");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([lines.join("\r\n")], { type: "text/calendar" }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  function googleLink(d) {
    const q = new URLSearchParams({ action: "TEMPLATE", text: `SDU: ${d.title}`, dates: `${d.due_date.replace(/-/g, "")}/${plusDay(d.due_date)}`, details: d.description || "" });
    return `https://calendar.google.com/calendar/render?${q}`;
  }

  let countdownTimer;
  let dlIndex = null; // position of the shown deadline in view.deadlines
  let dlDirection = 0; // -1 / 1 for the slide animation
  const nextOpenIndex = () => view.deadlines.findIndex((d) => d.due_date && !d.task_done && dueMoment(d) >= new Date());

  function deadlines() {
    clearInterval(countdownTimer);
    const box = $("deadlineBox");
    const list = view.deadlines;
    document.querySelectorAll("[data-dl-ics-all]").forEach((b) => (b.hidden = !list.some((d) => d.due_date)));
    if (!list.length) {
      box.innerHTML = `<section class="card"><div class="card-body">${UI.empty("The admissions office has not published deadlines yet.")}</div></section>`;
      return;
    }
    const nextIdx = nextOpenIndex();
    if (dlIndex === null || dlIndex >= list.length) dlIndex = nextIdx >= 0 ? nextIdx : list.length - 1;
    const d = list[dlIndex];
    const doneCount = list.filter((x) => x.task_done).length;
    const date = d.due_date ? UI.parseStamp(d.due_date) : null;
    const when = date ? (d.start_date ? `${fmtDay(d.start_date, false)} – ${fmtDay(d.due_date)}` : fmtDay(d.due_date)) : d.estimated_period || "Date to be set";
    const future = date && dueMoment(d) >= new Date();
    const cls = d.task_done ? "done" : d.overdue ? "overdue" : d.urgent ? "urgent" : !date ? "estimate" : "";
    const tags = [
      dlIndex === nextIdx ? '<span class="dl-tag next">Next deadline</span>' : "",
      d.task_done ? '<span class="dl-tag done">Done</span>' : "",
      d.overdue && !d.task_done ? '<span class="dl-tag overdue">Overdue</span>' : "",
      d.urgent && !d.task_done ? `<span class="dl-tag overdue">${d.days_left === 0 ? "Due today" : `${d.days_left} ${d.days_left === 1 ? "day" : "days"} left`}</span>` : "",
      d.status === "confirmed" ? '<span class="tag-verified">Confirmed</span>' : "",
    ].join("");
    const check = d.auto_done
      ? `<span class="dl-check auto" title="Completed in your application"><input type="checkbox" checked disabled aria-label="${esc(d.title)}: completed in your application"> Done in your application</span>`
      : `<label class="dl-check"><input type="checkbox" data-dl-done="${d.id}" ${d.marked_done ? "checked" : ""}> <span>${d.marked_done ? "Done" : "Mark as done"}</span></label>`;
    const side = d.task_done
      ? `<div class="dl-state done"><span class="big">✓</span><span>Completed</span></div>`
      : future
        ? `<p class="dl-side-label">Time left</p><div class="countdown" id="countdown" role="timer" aria-live="off">${["days", "hours", "min", "sec"].map((u) => `<div><strong data-cd="${u}">–</strong><span>${u}</span></div>`).join("")}</div>`
        : date
          ? `<div class="dl-state overdue"><span class="big">!</span><span>${d.overdue ? "Overdue · contact the Admission Office" : "This date has passed"}</span></div>`
          : `<div class="dl-state"><span class="big">${CAL_ICON}</span><span>The date will be announced</span></div>`;

    const dated = list.map((x, i) => ({ x, i })).filter(({ x }) => x.due_date);
    let timeline = "";
    if (dated.length) {
      const firstIso = dated.reduce((m, { x }) => (x.start_date && x.start_date < m ? x.start_date : m), dated[0].x.due_date);
      const first = UI.parseStamp(firstIso);
      const last = UI.parseStamp(dated[dated.length - 1].x.due_date);
      const span = Math.max(1, last - first);
      const pos = (t) => Math.min(100, Math.max(0, ((t - first) / span) * 100));
      const now = new Date();
      const months = [];
      for (let m = new Date(first.getFullYear(), first.getMonth() + 1, 1); m <= last; m.setMonth(m.getMonth() + 1)) months.push(new Date(m));
      timeline = `<div class="dl-timeline" aria-label="Admission timeline">
        <div class="track"></div>
        ${now >= first && now <= last ? `<div class="today" style="left:${pos(now)}%"><span>Today</span></div>` : ""}
        ${months.map((m) => `<div class="month" style="left:${pos(m)}%"><span>${m.toLocaleDateString("en-GB", { month: "short" })}</span></div>`).join("")}
        ${dated.map(({ x, i }, n) => `<button type="button" class="pin ${x.task_done ? "done" : i === nextIdx ? "next" : ""} ${i === dlIndex ? "selected" : ""} ${n % 2 ? "low" : ""}" style="left:${pos(UI.parseStamp(x.due_date))}%" data-dl-go="${i}" title="${esc(x.title)} · ${esc(fmtDay(x.due_date))}" ${i === dlIndex ? 'aria-current="true"' : ""}><span class="dot"></span><span class="pin-label">${esc(fmtDay(x.due_date, false))}</span></button>`).join("")}
      </div>
      <div class="dl-range small muted"><span>${esc(fmtDay(firstIso))}</span><span>${esc(fmtDay(dated[dated.length - 1].x.due_date))}</span></div>`;
    }

    box.innerHTML = `<section class="card dl-card"><div class="card-body">
      <div class="dl-head">
        <p class="dl-count">Deadline <strong>${dlIndex + 1}</strong> of ${list.length}</p>
        <div class="dl-progress"><span><strong>${doneCount}</strong> of ${list.length} done</span>
          <div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="${list.length}" aria-valuenow="${doneCount}" aria-label="Deadlines done"><span style="width:${Math.round((doneCount / list.length) * 100)}%"></span></div></div>
      </div>
      ${timeline}
      <article class="dl-focus ${cls} ${dlDirection > 0 ? "from-right" : dlDirection < 0 ? "from-left" : ""}" id="dl-${d.id}" aria-live="polite">
        <div class="dl-date">${date ? `<strong>${date.getDate()}</strong><span>${date.toLocaleDateString("en-GB", { month: "long", year: "numeric" })}</span><span class="small muted">${date.toLocaleDateString("en-GB", { weekday: "long" })}</span>` : `<span class="cal-icon">${CAL_ICON}</span><span class="small muted">Date to be set</span>`}</div>
        <div class="dl-main">
          ${tags ? `<div class="dl-tags">${tags}</div>` : ""}
          <h3>${esc(d.title)}</h3>
          <p class="deadline-period">${esc(when)}</p>
          ${d.applicant_group ? `<p class="small muted">For: ${esc(d.applicant_group)}</p>` : ""}
          ${d.description ? `<p class="deadline-desc">${esc(d.description)}</p>` : ""}
          ${date ? `<div class="dl-actions"><button type="button" class="link-btn" data-dl-ics="${d.id}">Add to calendar (.ics)</button><a href="${esc(googleLink(d))}" target="_blank" rel="noopener">Google Calendar ↗</a></div>` : ""}
        </div>
        <div class="dl-side">${side}${check}</div>
      </article>
      <nav class="dl-nav" aria-label="Browse deadlines">
        <button class="btn ghost small" type="button" data-dl-step="-1" ${dlIndex === 0 ? "disabled" : ""}>← Previous</button>
        <div class="dl-dots">${list.map((x, i) => `<button type="button" class="dl-dot ${i === dlIndex ? "active" : ""} ${x.task_done ? "done" : i === nextIdx ? "next" : ""}" data-dl-go="${i}" aria-label="Deadline ${i + 1}: ${esc(x.title)}" ${i === dlIndex ? 'aria-current="true"' : ""}></button>`).join("")}</div>
        <button class="btn small" type="button" data-dl-step="1" ${dlIndex === list.length - 1 ? "disabled" : ""}>Next →</button>
      </nav>
    </div></section>`;
    if (window.SiteMotion) SiteMotion.drawDeadlines(box);
    dlDirection = 0;
    if (!future || d.task_done) return;
    const target = dueMoment(d);
    const tick = () => {
      const el = $("countdown");
      if (!el) return clearInterval(countdownTimer);
      const s = Math.max(0, Math.floor((target - new Date()) / 1000));
      const parts = { days: Math.floor(s / 86400), hours: Math.floor((s % 86400) / 3600), min: Math.floor((s % 3600) / 60), sec: s % 60 };
      for (const [k, v] of Object.entries(parts)) el.querySelector(`[data-cd="${k}"]`).textContent = k === "days" ? v : String(v).padStart(2, "0");
      if (s === 0) { clearInterval(countdownTimer); load(); }
    };
    tick();
    countdownTimer = setInterval(tick, 1000);
  }
  function showDeadline(i) {
    const max = view.deadlines.length - 1;
    const target = Math.min(max, Math.max(0, i));
    if (target === dlIndex) return;
    dlDirection = target > dlIndex ? 1 : -1;
    dlIndex = target;
    deadlines();
  }
  $("deadlineBox").addEventListener("click", (e) => {
    const step = e.target.closest("[data-dl-step]");
    if (step) return showDeadline(dlIndex + Number(step.dataset.dlStep));
    const go = e.target.closest("[data-dl-go]");
    if (go) return showDeadline(Number(go.dataset.dlGo));
    const ics = e.target.closest("[data-dl-ics]");
    if (ics) {
      const d = view.deadlines.find((x) => x.id === Number(ics.dataset.dlIcs));
      if (d) downloadIcs([d], `sdu-${d.id}.ics`);
    }
  });
  $("deadlineBox").addEventListener("change", async (e) => {
    const box = e.target.closest("[data-dl-done]");
    if (!box) return;
    box.disabled = true;
    try {
      const res = await api(`/me/deadlines/${box.dataset.dlDone}/done`, { method: "PUT", body: JSON.stringify({ done: box.checked }) });
      view.deadlines = res.deadlines;
      deadlines();
      showToast(box.checked ? "Marked as done." : "Mark removed.", "success");
    } catch (error) {
      box.checked = !box.checked;
      box.disabled = false;
      showError(error);
    }
  });
  document.addEventListener("click", (e) => {
    if (!e.target.closest("[data-dl-ics-all]")) return;
    const dated = view.deadlines.filter((d) => d.due_date && !d.task_done);
    if (!dated.length) return showToast("There are no open dated deadlines to export.", "info");
    downloadIcs(dated, "sdu-deadlines.ics");
  });
  // Arrow keys and swipes browse the deadlines.
  document.addEventListener("keydown", (e) => {
    if (router.current() !== "deadlines" || !view || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.target.closest("input, select, textarea, [contenteditable], dialog")) return;
    if (e.key === "ArrowRight") { e.preventDefault(); showDeadline(dlIndex + 1); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); showDeadline(dlIndex - 1); }
  });
  let touchX = null;
  $("deadlineBox").addEventListener("touchstart", (e) => { touchX = e.target.closest(".dl-focus") ? e.touches[0].clientX : null; }, { passive: true });
  $("deadlineBox").addEventListener("touchend", (e) => {
    if (touchX === null) return;
    const dx = e.changedTouches[0].clientX - touchX;
    touchX = null;
    if (Math.abs(dx) > 50) showDeadline(dlIndex + (dx < 0 ? 1 : -1));
  });

  /* ---------------- Notifications ---------------- */
  // One page of notifications that fits the screen; "More" shows the older ones, "Newer" goes back.
  let notePage = 0;
  let notePageSize = 6;
  function fitPageSize() {
    const list = $("noticeList");
    const scroller = document.querySelector(".workspace-scroll");
    if (!list || !scroller || window.innerWidth < 768) return 6;
    const row = parseFloat(getComputedStyle(list).getPropertyValue("--row-h")) || 76;
    const top = list.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
    const reserve = 64 + 28 + parseFloat(getComputedStyle(scroller).paddingBottom || 0); // pager, card padding, page padding
    return Math.max(3, Math.min(12, Math.floor((scroller.clientHeight - top - reserve) / row)));
  }
  // Search box above the list: matches the title and the text (e.g. "deadline", "dormitory"), case ignored.
  let noteQuery = "";
  const noteMatches = () => {
    const words = noteQuery.toLowerCase().split(/\s+/).filter(Boolean);
    return words.length ? notifications.filter((n) => words.every((w) => `${n.title || ""} ${n.message || ""}`.toLowerCase().includes(w))) : notifications;
  };
  function renderNotes() {
    const list = $("noticeList");
    const shownNotes = noteMatches();
    const total = shownNotes.length;
    const pages = Math.max(1, Math.ceil(total / notePageSize));
    notePage = Math.min(notePage, pages - 1);
    const start = notePage * notePageSize;
    const rows = shownNotes.slice(start, start + notePageSize);
    list.innerHTML = total
      ? rows
          .map((n) => `<li class="${n.is_read ? "" : "unread"}" data-note="${n.id}"><span class="dot"></span><div class="notice-text"><div class="notice-title">${esc(n.title || "Update")}</div><div class="notice-body" title="${esc(n.message)}">${esc(n.message)}</div></div><div class="notice-side"><span class="small muted">${n.emailed ? '<span class="emailed-tag" title="Also sent to your email">✉ Emailed</span>' : ""}${fmtDateTime(n.created_at)}</span><span class="notice-actions">${n.link ? `<a class="small" href="${esc(n.link)}" data-note-link="${n.id}">Open</a>` : ""}${n.is_read ? "" : `<button class="link-btn small" type="button" data-read="${n.id}">Mark read</button>`}</span></div></li>`)
          .join("")
      : UI.empty(noteQuery ? `No notifications match “${noteQuery}”.` : "You have no notifications yet.");
    $("noticePager").hidden = total <= notePageSize;
    $("noticeInfo").textContent = total ? `${start + 1}–${start + rows.length} of ${total}` : "";
    $("noticeNewer").disabled = notePage === 0;
    $("noticeMore").disabled = notePage >= pages - 1;
  }
  async function notificationsView({ keepPage = false } = {}) {
    const list = $("noticeList");
    if (!keepPage) notePage = 0;
    if (!notifications.length) list.innerHTML = UI.loading();
    try {
      notifications = await api("/notifications");
    } catch (error) {
      list.innerHTML = UI.errorBox(error.message);
      return;
    }
    list.innerHTML = "";
    notePageSize = fitPageSize();
    renderNotes();
  }
  $("noticeMore").onclick = () => { notePage += 1; renderNotes(); };
  $("noticeQ").addEventListener("input", (e) => {
    noteQuery = e.target.value.trim();
    notePage = 0;
    renderNotes();
  });
  $("noticeNewer").onclick = () => { notePage = Math.max(0, notePage - 1); renderNotes(); };
  window.addEventListener("resize", () => {
    if (router.current() !== "notifications" || !notifications.length) return;
    const first = notePage * notePageSize;
    const size = fitPageSize();
    if (size === notePageSize) return;
    notePageSize = size;
    notePage = Math.floor(first / size);
    renderNotes();
  });
  async function markRead(id) {
    try {
      await api(`/notifications/${id}/read`, { method: "PATCH", body: "{}" });
      view.unread_notifications = Math.max(0, view.unread_notifications - 1);
      renderChrome();
    } catch {
      /* ignore */
    }
  }
  $("noticeList").addEventListener("click", async (event) => {
    const r = event.target.closest("[data-read]");
    if (r) {
      await markRead(r.dataset.read);
      notificationsView({ keepPage: true });
      return;
    }
    const l = event.target.closest("[data-note-link]");
    if (l) {
      const n = notifications.find((x) => String(x.id) === l.dataset.noteLink);
      if (n && !n.is_read) markRead(n.id);
    }
  });
  // Email copies of notifications: one switch per category, saved as soon as it is changed.
  $("emailSettings").onclick = async () => {
    let state;
    try {
      state = await api("/profile/email-notifications");
    } catch (error) {
      return showToast(error.message, "error");
    }
    const row = (c) => `<li class="switch-row"><label class="switch" for="mail-${c.key}"><span class="switch-text"><strong>${esc(c.label)}</strong><span class="small muted">${esc(c.hint)}</span></span><input type="checkbox" role="switch" id="mail-${c.key}" data-mail-key="${c.key}" ${c.on ? "checked" : ""} ${state.available ? "" : "disabled"}><span class="switch-track" aria-hidden="true"></span></label></li>`;
    const intro = state.available
      ? `<p class="muted">Besides this page, we can email these updates to <strong>${esc(state.email)}</strong>. Each update is emailed once.</p>`
      : `<div class="banner warning-banner">Email sending is not set up on this server yet, so updates are shown only here. The settings below take effect once it is set up.</div>`;
    UI.infoModal("Email notifications", `${intro}<ul class="switch-list">${state.categories.map(row).join("")}</ul><p class="small muted" id="mailSaved" aria-live="polite"></p>`, { wide: false });
    const body = UI.infoModal.current.modalBody;
    body.addEventListener("change", async (event) => {
      const box = event.target.closest("[data-mail-key]");
      if (!box) return;
      box.disabled = true;
      try {
        await api("/profile/email-notifications", { method: "PUT", body: JSON.stringify({ [box.dataset.mailKey]: box.checked }) });
        body.querySelector("#mailSaved").textContent = `Saved: ${box.closest(".switch").querySelector("strong").textContent} emails ${box.checked ? "on" : "off"}.`;
      } catch (error) {
        box.checked = !box.checked;
        showToast(error.message, "error");
      } finally {
        box.disabled = false;
      }
    });
  };

  $("readAll").onclick = async () => {
    try {
      await api("/notifications/read-all", { method: "POST", body: "{}" });
      view.unread_notifications = 0;
      renderChrome();
      notificationsView({ keepPage: true });
    } catch (error) {
      showError(error);
    }
  };

  /* ---------------- Dormitory ---------------- */
  function dorm() {
    const a = view.application;
    const st = view.settings;
    const box = $("dormBox");
    if (!st.dorm_enabled) {
      box.innerHTML = UI.empty("Dormitory applications are not open at the moment.");
      return;
    }
    const labels = { not_applied: "Not applied", submitted: "Request submitted, waiting for review", approved: "Place approved", rejected: "Request rejected", cancelled: "Request cancelled" };
    const active = ["submitted", "approved"].includes(a.dorm_status);
    box.innerHTML = `
      <p><strong>Status:</strong> ${esc(labels[a.dorm_status] || a.dorm_status)}</p>
      <p class="muted">Free places right now: ${st.dorm_free_spots} of ${st.dorm_total_spots}. A request does not guarantee a place; the housing office reviews every request.</p>
      ${a.dorm_comment ? `<p class="small">Comment: ${esc(a.dorm_comment)}</p>` : ""}
      <div class="cluster" style="margin-top:12px">${active ? '<button class="btn secondary" type="button" id="dormCancel">Cancel my request</button>' : `<button class="btn" type="button" id="dormApply" ${view.program ? "" : "disabled"}>Apply for a dormitory place</button>${view.program ? "" : '<span class="muted small">Choose your program first.</span>'}`}</div>`;
    const applyBtn = $("dormApply");
    if (applyBtn)
      applyBtn.onclick = () =>
        busy(applyBtn, async () => {
          try {
            await api("/me/dorm", { method: "POST", body: "{}" });
            showToast("Dormitory request submitted.", "success");
            load();
          } catch (error) {
            showError(error);
          }
        });
    const cancelBtn = $("dormCancel");
    if (cancelBtn)
      cancelBtn.onclick = async () => {
        if (!(await UI.confirmDialog("Cancel your dormitory request?", a.dorm_status === "approved" ? "Your approved place will be released for other students." : "You can apply again later if places are still free.", "Cancel request", true))) return;
        try {
          await api("/me/dorm", { method: "DELETE" });
          load();
        } catch (error) {
          showError(error);
        }
      };
  }

  /* ---------------- Help & FAQ with the AI assistant ---------------- */
  function help() {
    if (helpMounted) return;
    helpMounted = true;
    HelpWidget.mount($("helpBox"), { assistant: true, isRoute: (key) => Object.hasOwn(ROUTES, key) });
  }

  // Keep the unread counter fresh while the page stays open.
  setInterval(async () => {
    if (!view || document.hidden) return;
    try {
      const { unread } = await api("/notifications/unread-count");
      if (unread !== view.unread_notifications) {
        view.unread_notifications = unread;
        renderChrome();
      }
    } catch {
      /* ignore */
    }
  }, 60_000);

  router.render();
  load();
})();
