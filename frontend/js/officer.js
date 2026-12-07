/* Admissions office dashboard (officers and administrators). All actions go through
   /api/officer and /api/documents; the server checks the role on every request. */
(function () {
  if (!requireLogin("officer", "admin")) return;
  const { esc, fmtDate, fmtDateTime, fmtSize, appBadge, docBadge, untBadge, busy } = UI;
  const $ = (id) => document.getElementById(id);
  const ROUTES = { overview: "Applications", application: "Application", documents: "Document queue", dorm: "Dormitory", notifications: "Notifications" };
  const state = { appPage: 1, docPage: 1, detailId: null };

  function showError(error) {
    const box = $("globalError");
    box.textContent = error.message || String(error);
    box.hidden = false;
    setTimeout(() => (box.hidden = true), 8000);
  }
  const hashParam = (name) => new URLSearchParams(location.hash.split("?")[1] || "").get(name);

  const router = UI.router({
    labels: ROUTES,
    fallback: "overview",
    onChange(key) {
      if (key === "overview") loadApplications();
      if (key === "application") loadDetail(Number(hashParam("id")));
      if (key === "documents") loadDocs();
      if (key === "dorm") loadDorm();
      if (key === "notifications") loadNotes();
    },
  });

  /* ---------------- Summary + application list ---------------- */
  let filtersReady = false;
  async function setupFilters() {
    if (filtersReady) return;
    filtersReady = true;
    try {
      const faculties = await api("/faculties");
      $("fFaculty").insertAdjacentHTML("beforeend", faculties.map((f) => `<option value="${f.id}">${esc(f.name)}</option>`).join(""));
      const programs = faculties.flatMap((f) => f.programs.map((p) => ({ ...p, faculty_id: f.id })));
      const fill = () => {
        const fid = $("fFaculty").value;
        $("fProgram").innerHTML = `<option value="">All programs</option>${programs.filter((p) => !fid || String(p.faculty_id) === fid).map((p) => `<option value="${p.id}">${esc(p.code)} ${esc(p.name)}</option>`).join("")}`;
      };
      $("fFaculty").addEventListener("change", fill);
      fill();
    } catch {
      /* filters stay generic */
    }
  }

  async function loadSummary() {
    try {
      const s = await api("/officer/summary");
      const current = $("fStatus").value;
      $("fStatus").innerHTML = `<option value="">All statuses</option>${s.statuses.map((x) => `<option value="${x.status}">${esc(x.label)} (${x.count})</option>`).join("")}`;
      $("fStatus").value = current;
      const count = (k) => (s.statuses.find((x) => x.status === k) || {}).count || 0;
      const tiles = [
        { label: "All applications", count: s.total, icon: "inbox", filter: { status: "", pending: "" } },
        { label: "Docs to review", count: s.apps_docs_pending ?? s.documents.under_review, icon: "file", tone: "warn", filter: { status: "", pending: "documents" } },
        { label: "UNT to verify", count: s.unt_pending, icon: "chart", tone: "warn", filter: { status: "", pending: "unt" } },
        { label: "Under review", count: count("eligibility_review"), icon: "list", tone: "info", filter: { status: "eligibility_review", pending: "" } },
        { label: "Awaiting decision", count: count("awaiting_final_decision"), icon: "shield", tone: "info", filter: { status: "awaiting_final_decision", pending: "" } },
        { label: "Corrections", count: count("documents_correction"), icon: "send", tone: "danger", filter: { status: "documents_correction", pending: "" } },
        { label: "Accepted", count: count("accepted"), icon: "check", tone: "ok", filter: { status: "accepted", pending: "" } },
        { label: "Enrolled", count: count("enrollment_completed"), icon: "award", tone: "ok", filter: { status: "enrollment_completed", pending: "" } },
      ];
      const queueLink = document.querySelector("[data-pending-docs]");
      queueLink.textContent = `Open document queue (${s.documents.under_review})`;
      const active = () => tiles.findIndex((t) => t.filter.status === $("fStatus").value && t.filter.pending === $("fPending").value);
      const paint = () => {
        const a = active();
        $("statusTiles").querySelectorAll("[data-tile]").forEach((b, i) => { b.classList.toggle("active", i === a); b.setAttribute("aria-pressed", String(i === a)); });
      };
      $("statusTiles").innerHTML = tiles
        .map((t, i) => `<button type="button" class="status-tile ${t.tone ? `tone-${t.tone}` : ""}${t.count ? "" : " is-zero"}" data-tile="${i}" aria-pressed="false"><span class="st-icon nav-icon" data-icon="${t.icon}"></span><b>${t.count}</b><span>${esc(t.label)}</span></button>`)
        .join("");
      if (window.Sidebar && Sidebar.icons) Sidebar.icons($("statusTiles"));
      paint();
      $("appFilters").addEventListener("change", paint);
      $("statusTiles").onclick = (e) => {
        const b = e.target.closest("[data-tile]");
        if (!b) return;
        const t = tiles[Number(b.dataset.tile)];
        $("fStatus").value = t.filter.status;
        $("fPending").value = t.filter.pending;
        paint();
        state.appPage = 1;
        loadApplications(false);
      };
      $("countDocs").textContent = s.documents.under_review;
      $("countDocs").hidden = !s.documents.under_review;
      $("countDorm").textContent = s.dorm_pending;
      $("countDorm").hidden = !s.dorm_pending;
    } catch (error) {
      showError(error);
    }
  }

  document.querySelector("[data-pending-docs]").addEventListener("click", () => {
    $("docFilters").reset();
    state.docPage = 1;
  });

  // "5/5 approved" with a coloured hint for what still needs the office or the applicant.
  function docCell(r) {
    const req = r.docs_required || 0;
    const ok = r.docs_approved || 0;
    const parts = [`<span class="doc-ratio${req && ok >= req ? " done" : ""}">${ok}/${req} approved</span>`];
    if (r.docs_pending) parts.push(`<span class="tag-unverified">${r.docs_pending} to review</span>`);
    if (r.docs_correction) parts.push(`<span class="doc-returned">${r.docs_correction} returned</span>`);
    return parts.join(" ");
  }

  async function loadApplications(withSummary = true) {
    await setupFilters();
    if (withSummary) loadSummary();
    const params = new URLSearchParams({ page: state.appPage });
    for (const [k, v] of new FormData($("appFilters"))) if (v) params.set(k, v);
    $("appRows").innerHTML = `<tr><td colspan="7">${UI.loading()}</td></tr>`;
    try {
      const res = await api(`/officer/applications?${params}`);
      $("appRows").innerHTML = res.rows.length
        ? res.rows
            .map(
              (r) => `<tr class="clickable" data-app="${r.id}" tabindex="0">
              <td data-label="Application"><strong>${esc(r.number)}</strong></td>
              <td data-label="Applicant">${esc(r.display_name)}<div class="muted small">IIN ${esc(r.iin)}</div></td>
              <td data-label="Program">${r.program_code ? `${esc(r.program_code)} ${esc(r.program_name)}` : '<span class="muted">Not chosen</span>'}</td>
              <td data-label="UNT" class="num">${r.total_score ?? "—"}${r.unt_status === "submitted" ? ' <span class="tag-unverified">check</span>' : ""}</td>
              <td data-label="Documents">${docCell(r)}</td>
              <td data-label="Status">${appBadge(r.status, r.status_label)}</td>
              <td data-label="Updated">${fmtDate(r.updated_at || r.created_at)}</td></tr>`
            )
            .join("")
        : `<tr><td colspan="7">${UI.empty("No applications match these filters.")}</td></tr>`;
      UI.pager($("appPager"), res, (p) => {
        state.appPage = p;
        loadApplications(false);
      });
    } catch (error) {
      $("appRows").innerHTML = `<tr><td colspan="7">${UI.errorBox(error.message)}</td></tr>`;
    }
  }
  let filterTimer;
  $("appFilters").addEventListener("input", () => {
    clearTimeout(filterTimer);
    filterTimer = setTimeout(() => {
      state.appPage = 1;
      loadApplications(false);
    }, 300);
  });
  $("appFilters").addEventListener("submit", (e) => e.preventDefault());
  const openRow = (e) => {
    const row = e.target.closest("[data-app]");
    if (row && (e.type === "click" || e.key === "Enter")) location.hash = `#/application?id=${row.dataset.app}`;
  };
  $("appRows").addEventListener("click", openRow);
  $("appRows").addEventListener("keydown", openRow);

  /* ---------------- Application detail ---------------- */
  async function loadDetail(id) {
    state.detailId = id;
    const box = $("detailBox");
    if (!id) {
      box.innerHTML = UI.empty("Choose an application from the list.");
      return;
    }
    box.innerHTML = UI.loading();
    try {
      renderDetail(await api(`/officer/applications/${id}`));
    } catch (error) {
      box.innerHTML = UI.errorBox(error.message);
    }
  }

  function renderDetail(d) {
    const a = d.application;
    const u = d.unt;
    $("detailTitle").textContent = `${a.number} · ${d.applicant.display_name}`;
    $("detailLead").textContent = `IIN ${d.applicant.iin} · ${d.applicant.email} · ${d.applicant.phone || ""}`;
    $("detailStatus").innerHTML = appBadge(a.status, a.status_label);
    document.title = `${a.number} · SDU Smart Enrollment`;
    const docRows = d.documents
      .map((item) => {
        const doc = item.document;
        return `<tr>
          <td data-label="Document"><strong>${esc(item.name)}</strong>${item.is_required ? "" : ' <span class="muted small">(optional)</span>'}${doc ? `<div class="muted small">${esc(doc.file_name)} · ${fmtSize(doc.size_bytes)} · v${doc.version}</div>` : ""}${doc && doc.reviewer_comment ? `<div class="small err">${esc(doc.reviewer_comment)}</div>` : ""}</td>
          <td data-label="Uploaded">${doc ? fmtDateTime(doc.uploaded_at) : "—"}</td>
          <td data-label="Status">${docBadge(item.status, item.status_label)}</td>
          <td data-label="Actions"><div class="inline-actions">${doc ? `<button class="btn secondary small" type="button" data-review="${doc.id}" data-document-name="${esc(item.name)}">Open &amp; review</button>` : ""}</div></td></tr>`;
      })
      .join("");
    const parts = [
      ["History of Kazakhstan", u && u.history_kz_score],
      ["Mathematical literacy", u && u.math_literacy_score],
      ["Reading literacy", u && u.reading_literacy_score],
      ["Profile subject 1", u && u.profile1_score],
      ["Profile subject 2", u && u.profile2_score],
    ].filter(([, v]) => v !== null && v !== undefined);
    const as = d.assessment;
    $("detailBox").innerHTML = `
      <div class="detail-grid">
        <div class="stack">
          <section class="card"><div class="card-header"><h3>1. Review documents</h3><span class="muted small">${d.document_summary.approvedCount}/${d.document_summary.requiredCount} approved</span></div><div class="card-body">
            <div class="table-wrap"><table class="data-table responsive"><thead><tr><th>Document</th><th>Uploaded</th><th>Status</th><th></th></tr></thead><tbody>${docRows}</tbody></table></div>
          </div></section>
          <section class="card"><div class="card-header"><h3>2. Verify UNT</h3>${u ? untBadge(u.status, u.status_label) : ""}</div><div class="card-body">
            ${u ? `<dl class="kv"><dt>Total</dt><dd>${esc(u.total_score)}</dd><dt>Profile subjects</dt><dd>${u.subject1_name ? `${esc(u.subject1_name)} + ${esc(u.subject2_name)}` : '<span class="err">Not entered (legacy score)</span>'}</dd>${parts.map(([l, v]) => `<dt>${esc(l)}</dt><dd>${esc(v)}</dd>`).join("")}<dt>Certificate</dt><dd>${esc(u.certificate_number || "—")}${u.test_year ? ` (${esc(u.test_year)})` : ""}</dd>${u.reviewer_comment ? `<dt>Comment</dt><dd>${esc(u.reviewer_comment)}</dd>` : ""}</dl>
              <div class="cluster" style="margin-top:12px">${u.status !== "verified" && u.complete ? '<button class="btn small" type="button" data-unt="verify">Verify results</button>' : ""}<button class="btn secondary small" type="button" data-unt="request_correction">Ask for a correction</button></div>
              <p class="muted small" style="margin-top:8px">Compare with the uploaded UNT certificate before verifying.</p>` : UI.empty("The applicant has not entered UNT results yet.")}
          </div></section>
        </div>
        <div class="stack">
          <section class="card decision-card"><div class="card-header"><h3>3. Record decision</h3></div><div class="card-body">${decisionHtml(d)}</div></section>
          <section class="card"><div class="card-header"><h3>Program</h3></div><div class="card-body">
            ${d.program ? `<p><strong>${esc(d.program.code)} ${esc(d.program.name)}</strong></p><p class="muted small">${esc(d.program.faculty_name)}</p><p class="small">Accepted: ${esc(d.program.combinations.join(", "))}</p>` : `<p class="muted">Not chosen.</p>`}
            ${d.legacy_program ? `<p class="small muted">Earlier choice (no longer offered): ${esc(d.legacy_program.program_name)}, ${esc(d.legacy_program.university)}</p>` : ""}
          </div></section>
          <section class="card"><div class="card-header"><h3>Preliminary assessment</h3></div><div class="card-body">
            <p><strong>${esc(as.label)}</strong></p><p class="small muted">${esc(as.summary)}</p>
            ${as.checks.length || as.reasons.length ? `<ul class="rule-checks" style="margin-top:8px">${as.checks.map((c) => `<li class="${c.ok === true ? "ok" : c.ok === false ? "fail" : "unknown"}"><span class="mark">${c.ok === true ? "✓" : c.ok === false ? "✕" : "?"}</span><span>${esc(c.text)}</span></li>`).join("")}${as.reasons.map((r) => `<li class="fail"><span class="mark">✕</span><span>${esc(r)}</span></li>`).join("")}</ul>` : ""}
            ${[...(as.missing_requirements || []), ...(as.indicative || []), ...as.funding].length ? `<ul class="rule-checks" style="margin-top:8px">${[...(as.missing_requirements || []), ...(as.indicative || []), ...as.funding].map((f) => `<li class="unknown"><span class="mark">!</span><span>${esc(f)}</span></li>`).join("")}</ul>` : ""}
            <p class="small muted" style="margin-top:8px">${esc(as.disclaimer)}</p>
          </div></section>
        </div>
      </div>`;
    state.detail = d;
  }
  function transitionLabel(t) {
    if (t.to === "eligibility_review" && state.detail?.application?.status === "documents_correction") return "Withdraw the correction request";
    return { eligibility_review: "Reopen the review", documents_correction: "Return to applicant for correction", accepted: "Accept", rejected: "Reject", enrollment_completed: "Mark enrollment completed" }[t.to] || t.label;
  }
  const TRANSITION_HINTS = {
    accepted: "Admission decision: the applicant is offered a place.",
    rejected: "Admission decision: the application is not accepted. A reason is required.",
    documents_correction: "Sends the application back. The applicant fixes it and submits again.",
    enrollment_completed: "Last step after acceptance, when the applicant is enrolled.",
    eligibility_review: "Takes the decision back. A reason is required.",
  };

  // What the officer can do now, and what is still missing before a decision.
  function decisionHtml(d) {
    const a = d.application;
    const docs = d.document_summary;
    const u = d.unt;
    const mark = (ok) => `<span class="ready-mark ${ok ? "ok" : ""}" aria-hidden="true">${ok ? "✓" : ""}</span>`;
    const ready = ["eligibility_review", "awaiting_final_decision", "accepted"].includes(a.status) || (a.status === "documents_correction" && a.correction_requested)
      ? `<ul class="ready-list">
          <li class="${docs.approvedCount >= docs.requiredCount ? "ok" : ""}">${mark(docs.approvedCount >= docs.requiredCount)}<span>Documents approved <strong>${docs.approvedCount} of ${docs.requiredCount}</strong></span></li>
          <li class="${u && u.status === "verified" ? "ok" : ""}">${mark(u && u.status === "verified")}<span>UNT results ${u && u.status === "verified" ? "verified" : "not verified yet"}</span></li>
        </ul>`
      : "";
    const waiting = {
      documents_correction: a.correction_requested ? `Returned to the applicant for correction${a.correction_comment ? `: “${esc(a.correction_comment)}”` : "."} The applicant has to fix it and submit again.` : "The applicant is fixing documents that need correction.",
      enrollment_completed: "Enrollment is complete. Nothing more to do.",
      rejected: "The application was rejected.",
    }[a.status] || (d.transitions.length ? "" : "The applicant has not submitted the application yet.");
    const withdrawing = a.status === "documents_correction";
    const buttons = d.transitions
      .map((t) => {
        const blocked = t.blocked && t.blocked.length;
        const kind = t.to === "rejected" ? "danger-outline" : t.to === "documents_correction" || t.to === "eligibility_review" ? "secondary" : "";
        return `<div class="decision-action">
            <button class="btn ${kind}" type="button" data-to="${t.to}" data-comment="${t.comment_required ? 1 : 0}"${blocked ? " disabled" : ""}>${esc(withdrawing && t.to === "eligibility_review" ? "Withdraw the correction request" : transitionLabel(t))}</button>
            <p class="small muted">${blocked ? `<span class="err">${t.blocked.map(esc).join(" ")}</span>` : esc(withdrawing && t.to === "eligibility_review" ? "Use it if you asked for a correction by mistake. The application goes back to Under review." : TRANSITION_HINTS[t.to] || "")}</p>
          </div>`;
      })
      .join("");
    return `${ready}${waiting ? `<p class="small muted decision-wait">${waiting}</p>` : ""}${buttons ? `<div class="decision-actions">${buttons}</div>` : ""}
      ${a.decision_comment ? `<p class="small" style="margin-top:12px"><strong>Decision note:</strong> ${esc(a.decision_comment)}</p>` : ""}${a.final_funding ? `<p class="small"><strong>Funding:</strong> ${a.final_funding === "grant" ? "State grant" : a.final_funding === "paid" ? "Paid study" : esc(a.final_funding)}</p>` : ""}`;
  }

  $("detailBox").addEventListener("click", async (event) => {
    const review = event.target.closest("[data-review]");
    if (review) return reviewDocument(Number(review.dataset.review), review.dataset.documentName);
    const untBtn = event.target.closest("[data-unt]");
    if (untBtn) return reviewUnt(untBtn.dataset.unt);
    const tr = event.target.closest("[data-to]");
    if (tr) return changeStatus(tr.dataset.to, tr.dataset.comment === "1", tr.textContent);
  });

  async function changeStatus(to, commentRequired, label) {
    const fields = [{ name: "comment", label: commentRequired ? "Comment for the applicant" : "Comment (optional)", type: "textarea", required: commentRequired, full: true }];
    if (to === "accepted") fields.unshift({ name: "final_funding", label: "Funding", type: "select", options: [{ value: "", label: "Not decided yet" }, { value: "grant", label: "State grant" }, { value: "paid", label: "Paid study" }], full: true });
    await UI.formModal({
      title: label,
      intro: to === "rejected" || to === "accepted" ? "This decision is shown to the applicant immediately and recorded in the history." : "",
      fields,
      submitLabel: label,
      danger: to === "rejected",
      onSubmit: async (values) => {
        const d = await api(`/officer/applications/${state.detailId}/transition`, { method: "POST", body: JSON.stringify({ to, ...values }) });
        renderDetail(d);
        showToast("Status updated.", "success");
      },
    });
  }

  async function reviewUnt(action) {
    if (action === "verify") {
      if (!(await UI.confirmDialog("Verify UNT results?", "Confirm that the score and subjects match the uploaded certificate.", "Verify"))) return;
      try {
        renderDetail(await api(`/officer/applications/${state.detailId}/unt`, { method: "PATCH", body: JSON.stringify({ action }) }));
        showToast("UNT results verified.", "success");
      } catch (error) {
        showError(error);
      }
      return;
    }
    await UI.formModal({
      title: "Ask for a UNT correction",
      fields: [{ name: "comment", label: "What should the applicant correct?", type: "textarea", required: true, full: true }],
      submitLabel: "Send",
      onSubmit: async (values) => renderDetail(await api(`/officer/applications/${state.detailId}/unt`, { method: "PATCH", body: JSON.stringify({ action, comment: values.comment }) })),
    });
  }

  /* Document preview with approve / correction / reject. */
  async function reviewDocument(docId, documentName, onDone) {
    const html = `<div class="document-review">
      <section class="review-preview">
        <div class="spread"><h3>1. Check the file</h3><button class="btn ghost small" type="button" data-download>Download</button></div>
        <div data-preview>${UI.loading("Loading preview…")}</div>
        <div data-history class="small muted"></div>
      </section>
      <form class="stack-sm review-decision">
        <h3>2. Record the result</h3>
        <div class="field"><label for="reviewAction">Decision</label>
          <select id="reviewAction" name="action" required>
            <option value="">Choose a decision</option>
            <option value="approve">Approve</option>
            <option value="request_correction">Request correction</option>
            <option value="reject">Reject document</option>
          </select>
        </div>
        <div class="field"><label for="reviewComment">Comment for the applicant</label>
          <textarea id="reviewComment" name="comment" rows="3" maxlength="1000" aria-describedby="reviewHint"></textarea>
          <p id="reviewHint" class="small muted">Required for correction or rejection. The applicant will see your comment.</p>
        </div>
        <p class="small err" data-review-error role="alert" hidden></p>
        <button class="btn" type="submit" data-save-review disabled>Save decision</button>
      </form>
    </div>`;
    const closed = UI.infoModal(documentName || "Review document", html);
    const modal = UI.infoModal.current;
    const preview = modal.querySelector("[data-preview]");
    const form = modal.querySelector("form");
    const action = form.elements.action;
    const comment = form.elements.comment;
    const save = form.querySelector("[data-save-review]");
    const errorBox = form.querySelector("[data-review-error]");
    let blobUrl;
    let saving = false;
    let saved = false;
    modal.querySelector("[data-download]").onclick = () => UI.openProtectedFile(`/api/documents/${docId}/file`, { download: true });

    UI.protectedBlobUrl(`/api/documents/${docId}/file`).then((file) => {
      if (!modal.isConnected) return URL.revokeObjectURL(file.url);
      blobUrl = file.url;
      preview.innerHTML = file.type.startsWith("image/")
        ? `<img class="preview-img" alt="Uploaded document" src="${blobUrl}">`
        : `<iframe class="preview-frame" title="Document preview" src="${blobUrl}"></iframe>`;
    }).catch((error) => {
      if (modal.isConnected) preview.innerHTML = UI.errorBox(error.message);
    });

    api(`/documents/${docId}/history`).then((h) => {
      if (modal.isConnected && h.versions.length > 1) {
        modal.querySelector("[data-history]").textContent = `Versions: ${h.versions.map((v) => `v${v.version} ${v.status}${v.is_current ? " (current)" : ""}`).join(", ")}`;
      }
    }).catch(() => {});

    action.addEventListener("change", () => {
      comment.required = ["request_correction", "reject"].includes(action.value);
      save.disabled = saving || !action.value;
      errorBox.hidden = true;
    });
    comment.addEventListener("input", () => { errorBox.hidden = true; });

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (saving || !action.value) return;
      const note = comment.value.trim();
      if (comment.required && !note) {
        errorBox.textContent = "Enter a reason for the applicant.";
        errorBox.hidden = false;
        comment.focus();
        return;
      }
      saving = true;
      errorBox.hidden = true;
      action.disabled = comment.disabled = save.disabled = true;
      save.textContent = "Saving…";
      try {
        await api(`/documents/${docId}`, { method: "PATCH", body: JSON.stringify({ action: action.value, comment: note }) });
        saved = true;
        showToast(action.value === "approve" ? "Document approved." : "Decision saved. The applicant was notified.", "success");
        if (modal.isConnected) modal.querySelector("[data-close]").click();
        else refresh();
      } catch (error) {
        errorBox.textContent = error.message;
        errorBox.hidden = false;
      } finally {
        saving = false;
        action.disabled = comment.disabled = save.disabled = false;
        save.textContent = "Save decision";
      }
    });

    function refresh() {
      if (onDone && router.current() === "documents") onDone();
      else if (!onDone && state.detailId && router.current() === "application") loadDetail(state.detailId);
    }
    await closed;
    if (blobUrl) URL.revokeObjectURL(blobUrl);
    if (saved) refresh();
  }

  /* ---------------- Document queue ---------------- */
  async function loadDocs() {
    const params = new URLSearchParams({ page: state.docPage });
    for (const [k, v] of new FormData($("docFilters"))) if (v) params.set(k, v);
    $("docRows").innerHTML = `<tr><td colspan="5">${UI.loading()}</td></tr>`;
    try {
      const res = await api(`/officer/documents?${params}`);
      $("docRows").innerHTML = res.rows.length
        ? res.rows
            .map(
              (r) => `<tr><td data-label="Document"><strong>${esc(r.doc_type)}</strong><div class="muted small">${esc(r.file_name)} · ${fmtSize(r.size_bytes)}${r.version > 1 ? ` · v${r.version}` : ""}</div></td>
            <td data-label="Applicant"><a href="#/application?id=${r.application_id}">${esc(r.display_name)}</a><div class="muted small">${esc(r.number)} · IIN ${esc(r.iin)}</div></td>
            <td data-label="Uploaded">${fmtDateTime(r.uploaded_at)}</td><td data-label="Status">${docBadge(r.status, r.status_label)}</td>
            <td><button class="btn secondary small" type="button" data-review="${r.id}" data-document-name="${esc(r.doc_type)}">Open &amp; review</button></td></tr>`
            )
            .join("")
        : `<tr><td colspan="5">${UI.empty(params.get("status") === "under_review" && !params.has("q") ? "You’re caught up. No documents are waiting for review." : "No documents match these filters.")}</td></tr>`;
      UI.pager($("docPager"), res, (p) => {
        state.docPage = p;
        loadDocs();
      });
    } catch (error) {
      $("docRows").innerHTML = `<tr><td colspan="5">${UI.errorBox(error.message)}</td></tr>`;
    }
  }
  $("docFilters").addEventListener("input", () => {
    clearTimeout(filterTimer);
    filterTimer = setTimeout(() => {
      state.docPage = 1;
      loadDocs();
    }, 300);
  });
  $("docFilters").addEventListener("submit", (e) => e.preventDefault());
  $("docRows").addEventListener("click", (event) => {
    const b = event.target.closest("[data-review]");
    if (b) reviewDocument(Number(b.dataset.review), b.dataset.documentName, () => {
      loadDocs();
      loadSummary();
    });
  });

  /* ---------------- Dormitory ---------------- */
  async function loadDorm() {
    $("dormRows").innerHTML = `<tr><td colspan="6">${UI.loading()}</td></tr>`;
    try {
      const res = await api("/officer/dorm");
      $("dormLead").textContent = `${res.taken_spots} of ${res.total_spots} places taken, ${res.free_spots} free. Approving a request reserves a place.`;
      const labels = { submitted: ["Waiting", "badge-review"], approved: ["Approved", "badge-approved"], rejected: ["Rejected", "badge-rejected"], cancelled: ["Cancelled", "badge-neutral"] };
      $("dormRows").innerHTML = res.rows.length
        ? res.rows
            .map((r) => {
              const l = labels[r.dorm_status] || [r.dorm_status, ""];
              return `<tr><td data-label="Application"><a href="#/application?id=${r.id}">${esc(r.number)}</a></td><td data-label="Applicant">${esc(r.display_name)}</td><td data-label="Program">${esc(r.program_name || "—")}</td><td data-label="Requested">${fmtDateTime(r.dorm_requested_at)}</td><td data-label="Status">${UI.badge(l[0], l[1])}${r.dorm_comment ? `<div class="muted small">${esc(r.dorm_comment)}</div>` : ""}</td>
              <td><div class="inline-actions">${r.dorm_status === "submitted" ? `<button class="btn small" type="button" data-dorm="${r.id}" data-act="approve" ${res.free_spots ? "" : "disabled title=\"No free places\""}>Approve</button><button class="btn secondary small" type="button" data-dorm="${r.id}" data-act="reject">Reject</button>` : r.dorm_status === "approved" ? `<button class="btn ghost small" type="button" data-dorm="${r.id}" data-act="revoke">Revoke</button>` : ""}</div></td></tr>`;
            })
            .join("")
        : `<tr><td colspan="6">${UI.empty("No dormitory requests yet.")}</td></tr>`;
    } catch (error) {
      $("dormRows").innerHTML = `<tr><td colspan="6">${UI.errorBox(error.message)}</td></tr>`;
    }
  }
  $("dormRows").addEventListener("click", async (event) => {
    const b = event.target.closest("[data-dorm]");
    if (!b) return;
    const act = b.dataset.act;
    const send = async (comment) => {
      await api(`/officer/dorm/${b.dataset.dorm}`, { method: "PATCH", body: JSON.stringify({ action: act, comment }) });
      showToast("Dormitory request updated.", "success");
      loadDorm();
      loadSummary();
    };
    if (act === "approve") {
      try {
        await busy(b, () => send(""));
      } catch (error) {
        showError(error);
        loadDorm();
      }
      return;
    }
    await UI.formModal({ title: act === "reject" ? "Reject dormitory request" : "Revoke dormitory place", fields: [{ name: "comment", label: "Reason for the applicant", type: "textarea", required: true, full: true }], submitLabel: act === "reject" ? "Reject" : "Revoke", danger: true, onSubmit: (v) => send(v.comment) });
  });

  /* ---------------- Notifications ---------------- */
  async function loadNotes() {
    try {
      const rows = await api("/notifications");
      $("noticeList").innerHTML = rows.length ? rows.map((n) => `<li class="${n.is_read ? "" : "unread"}"><span class="dot"></span><div><div class="notice-title">${esc(n.title || "Update")}</div><div class="notice-body">${esc(n.message)}</div></div><div class="small muted">${fmtDateTime(n.created_at)}</div></li>`).join("") : UI.empty("No notifications.");
      if (rows.some((n) => !n.is_read)) api("/notifications/read-all", { method: "POST", body: "{}" }).catch(() => {});
    } catch (error) {
      $("noticeList").innerHTML = UI.errorBox(error.message);
    }
  }

  router.render();
})();
