/* Shared UI helpers for SDU Smart Enrollment pages (load after api.js).
   Text strings live here and in each page in English; keep them in one place per page so the
   interface can later be localized to Kazakh and Russian. */
(function () {
  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" }[c]));

  function parseStamp(value) {
    if (!value) return null;
    const text = String(value);
    const d = /^\d{4}-\d{2}-\d{2}$/.test(text) ? new Date(text + "T00:00:00") : new Date(text.replace(" ", "T") + (/[zZ+]/.test(text.slice(10)) ? "" : "Z"));
    return Number.isNaN(d.getTime()) ? null : d;
  }
  function fmtDate(value) {
    const d = parseStamp(value);
    return d ? d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "—";
  }
  function fmtDateTime(value) {
    const d = parseStamp(value);
    return d ? d.toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—";
  }
  function fmtSize(bytes) {
    if (!bytes && bytes !== 0) return "";
    return bytes > 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }

  const APP_STATUS_CLASS = {
    draft: "badge-neutral",
    documents_pending: "badge-pending",
    documents_under_review: "badge-review",
    documents_correction: "badge-rejected",
    unt_submitted: "badge-review",
    program_selected: "badge-info",
    eligibility_review: "badge-review",
    awaiting_final_decision: "badge-review",
    accepted: "badge-approved",
    rejected: "badge-rejected",
    enrollment_completed: "badge-approved",
  };
  const DOC_STATUS_CLASS = { missing: "badge-neutral", under_review: "badge-review", approved: "badge-approved", correction_required: "badge-rejected", rejected: "badge-rejected" };
  const UNT_STATUS_CLASS = { submitted: "badge-review", verified: "badge-approved", needs_review: "badge-rejected", incomplete: "badge-pending" };

  function badge(text, cls) {
    return `<span class="badge ${cls || "badge-neutral"}">${esc(text)}</span>`;
  }
  const appBadge = (status, label) => badge(label || status, APP_STATUS_CLASS[status]);
  const docBadge = (status, label) => badge(label || status, DOC_STATUS_CLASS[status]);
  const untBadge = (status, label) => badge(label || status, UNT_STATUS_CLASS[status]);

  const loading = (text = "Loading…") => `<div class="loading-state" role="status">${esc(text)}</div>`;
  const empty = (text, action = "") => `<div class="empty-state"><span class="empty-state-icon" aria-hidden="true">i</span><span>${esc(text)}</span>${action}</div>`;
  const errorBox = (text) => `<div class="banner error-banner" role="alert">${esc(text)}</div>`;

  // Prevents double submissions and shows a spinner on the button.
  async function busy(button, task) {
    if (!button || button.disabled) return;
    button.disabled = true;
    button.classList.add("loading");
    try {
      return await task();
    } finally {
      button.disabled = false;
      button.classList.remove("loading");
    }
  }

  // Hash router for single-page dashboards. views: { key: label }.
  // aliases: old route keys that now live on another page, e.g. { program: "faculty" }.
  function router({ labels, fallback, onChange, aliases = {} }) {
    const current = () => {
      let key = location.hash.replace(/^#\/?/, "").split("?")[0];
      if (aliases[key]) key = aliases[key];
      return labels[key] ? key : fallback;
    };
    const render = () => {
      const raw = location.hash.replace(/^#\/?/, "").split("?")[0];
      if (aliases[raw]) history.replaceState(null, "", `#/${aliases[raw]}`);
      const key = current();
      document.body.dataset.route = key;
      document.querySelectorAll("[data-route-view]").forEach((view) => (view.hidden = view.dataset.routeView !== key));
      document.querySelectorAll("[data-route-link]").forEach((link) => {
        const active = link.dataset.routeLink === key;
        link.classList.toggle("active", active);
        if (active) link.setAttribute("aria-current", "page");
        else link.removeAttribute("aria-current");
      });
      const heading = document.getElementById("routeHeading");
      if (heading) heading.textContent = labels[key];
      document.title = `${labels[key]} · SDU Smart Enrollment`;
      const sidebar = document.querySelector(".shell-sidebar");
      const toggle = document.getElementById("shellMenuToggle");
      if (sidebar) sidebar.classList.remove("open");
      if (toggle) toggle.setAttribute("aria-expanded", "false");
      const scroller = document.querySelector(".workspace-scroll");
      if (scroller) scroller.scrollTop = 0;
      if (onChange) onChange(key);
    };
    window.addEventListener("hashchange", render);
    const toggle = document.getElementById("shellMenuToggle");
    const sidebar = document.querySelector(".shell-sidebar");
    if (toggle && sidebar) {
      toggle.addEventListener("click", () => {
        const open = sidebar.classList.toggle("open");
        toggle.setAttribute("aria-expanded", String(open));
      });
    }
    return { render, current };
  }

  /**
   * Modal with a form. fields: [{ name, label, type: text|textarea|number|select|checkbox|date|email|tel|password,
   * value, options: [{value,label}], required, hint, full, min, max }]
   * Resolves with an object of values, or null when cancelled. onSubmit(values) may throw an
   * error with .errors to show field messages; the modal stays open until it succeeds.
   */
  // Extra field options (round 31): maxlength (live "12/30" counter), check(value) -> message or "" (run while
  // typing once the field was left, and on Save), allow (RegExp of characters that may be typed; others are
  // dropped), upper/lower (case as typed), type "chips" (toggle pills, value = array) and type "multipick"
  // (a compact "Choose…" dropdown with search and checkboxes, value = array). size: sm | md | lg; cols: 2 | 3.
  function formModal({ title, intro = "", fields, submitLabel = "Save", wide = false, size = "", cols = 2, onSubmit, danger = false }) {
    const backdrop = document.createElement("div");
    backdrop.className = "modal-backdrop";
    const modal = document.createElement("section");
    modal.className = `modal form-modal size-${size || (wide ? "lg" : "md")}`;
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    const titleId = `fm-${Math.random().toString(36).slice(2, 8)}`;
    modal.setAttribute("aria-labelledby", titleId);
    const input = (f) => {
      const id = `${titleId}-${f.name}`;
      const req = f.required ? ' required aria-required="true"' : "";
      const val = f.value ?? "";
      const ml = f.maxlength ? ` maxlength="${f.maxlength}"` : "";
      const counter = f.maxlength ? `<span class="field-count" data-count-for="${f.name}" aria-live="polite">${String(val).length}/${f.maxlength}</span>` : "";
      let control;
      if (f.type === "chips") {
        const on = (val || []).map(String);
        control = `<div class="chip-pick" id="${id}" data-chips="${f.name}" role="group" aria-label="${esc(f.label)}">${(f.options || []).map((o) => `<button type="button" class="chip-opt" data-value="${esc(o.value)}" aria-pressed="${on.includes(String(o.value))}">${esc(o.label)}</button>`).join("")}</div>`;
      } else if (f.type === "multipick") {
        const on = (val || []).map(String);
        control = `<div class="mp" data-mp="${f.name}"><button type="button" class="mp-btn" id="${id}" aria-haspopup="listbox" aria-expanded="false"><span class="mp-sum"></span><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button>
          <div class="mp-pop" hidden><input type="search" class="mp-q" placeholder="Type to filter…" aria-label="Filter ${esc(f.label)}"><ul class="mp-list" role="listbox" aria-multiselectable="true">${(f.options || []).map((o) => `<li><label><input type="checkbox" value="${esc(o.value)}"${on.includes(String(o.value)) ? " checked" : ""}><span>${esc(o.label)}</span></label></li>`).join("")}</ul>
          <div class="mp-foot"><span class="muted small mp-count"></span><button type="button" class="btn small" data-mp-done>Done</button></div></div></div>`;
      } else if (f.type === "textarea") control = `<textarea id="${id}" name="${f.name}"${req} rows="${f.rows || 4}"${ml}>${esc(val)}</textarea>`;
      else if (f.type === "select")
        control = `<select id="${id}" name="${f.name}"${req}${f.multiple ? " multiple size=\"8\"" : ""}>${(f.options || [])
          .map((o) => `<option value="${esc(o.value)}"${(f.multiple ? (val || []).map(String).includes(String(o.value)) : String(o.value) === String(val)) ? " selected" : ""}>${esc(o.label)}</option>`)
          .join("")}</select>`;
      else if (f.type === "image")
        return `<div class="field full img-field"><span class="field-label">${esc(f.label)}</span><div class="img-pick">
          <div class="img-frame"><img class="img-preview" src="${esc(val)}" alt=""${val ? "" : " hidden"}><span class="img-empty"${val ? " hidden" : ""} aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/></svg></span></div>
          <div class="img-actions"><label class="btn secondary small" for="${id}">${val ? "Replace picture" : "Upload picture"}</label><input id="${id}" class="sr-only" type="file" name="${f.name}" accept="image/png,image/jpeg,image/webp"><button type="button" class="btn ghost small" data-img-clear${val ? "" : " hidden"}>Remove</button>
          ${f.hint ? `<span class="field-hint">${esc(f.hint)}</span>` : ""}</div></div><div class="field-message" hidden></div></div>`;
      else if (f.type === "checkbox") return `<div class="field${f.full ? " full" : ""}"><label class="check-inline"><input type="checkbox" id="${id}" name="${f.name}"${val ? " checked" : ""}> ${esc(f.label)}</label>${f.hint ? `<span class="field-hint">${esc(f.hint)}</span>` : ""}<div class="field-message" hidden></div></div>`;
      else control = `<input id="${id}" name="${f.name}" type="${f.type || "text"}" value="${esc(val)}"${req}${ml}${f.min !== undefined ? ` min="${f.min}"` : ""}${f.max !== undefined ? ` max="${f.max}"` : ""}${f.placeholder ? ` placeholder="${esc(f.placeholder)}"` : ""}>`;
      return `<div class="field${f.full ? " full" : ""}"><label for="${id}">${esc(f.label)}${f.required ? '<span class="required-mark" aria-hidden="true">*</span>' : ""}</label>${control}${f.hint || counter ? `<div class="field-foot">${f.hint ? `<span class="field-hint">${esc(f.hint)}</span>` : "<span></span>"}${counter}</div>` : ""}<div class="field-message" hidden></div></div>`;
    };
    modal.innerHTML = `<div class="modal-header"><h2 id="${titleId}"></h2></div>
      <form novalidate><div class="modal-body">${intro ? `<p class="lead" style="margin-bottom:12px">${esc(intro)}</p>` : ""}
      <div class="banner error-banner" data-form-error hidden></div><div class="form-grid${cols === 3 ? " three" : ""}">${fields.map(input).join("")}</div></div>
      <div class="modal-footer"><button class="btn ghost" type="button" data-cancel>Cancel</button><button class="btn${danger ? " danger" : ""}" type="submit">${esc(submitLabel)}</button></div></form>`;
    modal.querySelector("h2").textContent = title;
    backdrop.appendChild(modal);
    document.body.appendChild(backdrop);
    const form = modal.querySelector("form");
    const previous = document.activeElement;
    // Picture fields: preview the chosen file, check type and size before anything is sent.
    for (const f of fields.filter((x) => x.type === "image")) {
      const el = form.elements[f.name];
      const wrap = el.closest(".img-field");
      const img = wrap.querySelector(".img-preview");
      const empty = wrap.querySelector(".img-empty");
      const clear = wrap.querySelector("[data-img-clear]");
      const msg = wrap.querySelector(".field-message");
      const show = (src) => {
        img.hidden = !src;
        empty.hidden = !!src;
        clear.hidden = !src;
        if (src) img.src = src;
      };
      el.onchange = () => {
        const file = el.files[0];
        msg.hidden = true;
        if (!file) return;
        if (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > 2 * 1024 * 1024) {
          el.value = "";
          msg.textContent = "Choose a JPG, PNG or WEBP picture up to 2 MB.";
          msg.hidden = false;
          return;
        }
        el.dataset.removed = "";
        show(URL.createObjectURL(file));
      };
      clear.onclick = () => {
        el.value = "";
        el.dataset.removed = "1";
        show("");
      };
    }
    // Toggle pills.
    form.querySelectorAll("[data-chips]").forEach((g) => {
      g.onclick = (e) => {
        const b = e.target.closest(".chip-opt");
        if (b) b.setAttribute("aria-pressed", String(b.getAttribute("aria-pressed") !== "true"));
      };
    });
    // Compact multi-select: the summary shows the first choices as chips and "+N"; the list opens over the form.
    form.querySelectorAll("[data-mp]").forEach((mp) => {
      const btn = mp.querySelector(".mp-btn");
      const pop = mp.querySelector(".mp-pop");
      const q = mp.querySelector(".mp-q");
      const boxes = [...mp.querySelectorAll(".mp-list input")];
      const summary = () => {
        const on = boxes.filter((b) => b.checked).map((b) => b.nextElementSibling.textContent);
        mp.querySelector(".mp-sum").innerHTML = on.length
          ? `${on.slice(0, 3).map((t) => `<span class="mp-chip">${esc(t)}</span>`).join("")}${on.length > 3 ? `<span class="mp-more">+${on.length - 3}</span>` : ""}`
          : '<span class="muted">Choose…</span>';
        mp.querySelector(".mp-count").textContent = `${on.length} selected`;
      };
      const place = () => {
        const r = btn.getBoundingClientRect();
        const below = window.innerHeight - r.bottom;
        pop.style.left = `${r.left}px`;
        pop.style.width = `${r.width}px`;
        if (below < 280 && r.top > below) {
          pop.style.top = "";
          pop.style.bottom = `${window.innerHeight - r.top + 4}px`;
        } else {
          pop.style.bottom = "";
          pop.style.top = `${r.bottom + 4}px`;
        }
      };
      const open = (on) => {
        pop.hidden = !on;
        btn.setAttribute("aria-expanded", String(on));
        if (on) {
          place();
          q.value = "";
          boxes.forEach((b) => (b.closest("li").hidden = false));
          q.focus();
        }
      };
      btn.onclick = () => open(pop.hidden);
      mp.querySelector("[data-mp-done]").onclick = () => {
        open(false);
        btn.focus();
      };
      q.oninput = () => {
        const words = q.value.toLowerCase().split(/\s+/).filter(Boolean);
        boxes.forEach((b) => (b.closest("li").hidden = !words.every((w) => b.nextElementSibling.textContent.toLowerCase().includes(w))));
      };
      mp.addEventListener("change", summary);
      mp.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && !pop.hidden) {
          e.stopPropagation();
          open(false);
          btn.focus();
        }
      });
      backdrop.addEventListener("mousedown", (e) => {
        if (!pop.hidden && !mp.contains(e.target)) open(false);
      });
      summary();
    });
    // Typing rules: characters outside "allow" are dropped, and upper/lower case is applied as you type.
    for (const f of fields.filter((x) => x.allow || x.upper || x.lower)) {
      const el = form.elements[f.name];
      el.addEventListener("input", () => {
        const pos = el.selectionStart;
        const before = el.value;
        let v = before;
        if (f.allow) v = [...v].filter((ch) => f.allow.test(ch)).join("");
        if (f.upper) v = v.toUpperCase();
        if (f.lower) v = v.toLowerCase();
        if (v !== before) {
          el.value = v;
          const p = Math.max(0, pos - (before.length - v.length));
          el.setSelectionRange(p, p);
        }
      });
    }
    // Quality checks: shown while typing once the field has been left, and all of them on Save.
    const showMsg = (f, message) => {
      const el = form.elements[f.name];
      const msg = el.closest(".field").querySelector(".field-message");
      msg.textContent = message || "";
      msg.hidden = !message;
      el.classList.toggle("is-invalid", Boolean(message));
      if (message) el.setAttribute("aria-invalid", "true");
      else el.removeAttribute("aria-invalid");
    };
    const runCheck = (f) => {
      const el = form.elements[f.name];
      const value = el.value.trim();
      const message = value ? f.check(value) || "" : "";
      showMsg(f, message);
      return message;
    };
    for (const f of fields.filter((x) => x.check)) {
      const el = form.elements[f.name];
      el.addEventListener("blur", () => {
        el.dataset.touched = "1";
        runCheck(f);
      });
      el.addEventListener("input", () => {
        if (el.dataset.touched) runCheck(f);
      });
    }
    // Fields with a length limit show a live "12/30" counter that turns amber near the limit.
    for (const f of fields.filter((x) => x.maxlength)) {
      const el = form.elements[f.name];
      const count = form.querySelector(`[data-count-for="${f.name}"]`);
      const upd = () => {
        const n = el.value.length;
        count.textContent = `${n}/${f.maxlength}`;
        count.classList.toggle("near", n >= f.maxlength * 0.9);
      };
      el.addEventListener("input", upd);
      upd();
    }
    (form.querySelector("input,select,textarea") || form.querySelector("[data-cancel]")).focus();
    const read = () => {
      const out = {};
      for (const f of fields) {
        const el = form.elements[f.name];
        if (f.type === "checkbox") out[f.name] = el.checked;
        else if (f.type === "image") out[f.name] = { file: el.files[0] || null, removed: el.dataset.removed === "1" };
        else if (f.type === "chips") out[f.name] = [...form.querySelectorAll(`[data-chips="${f.name}"] [aria-pressed="true"]`)].map((b) => b.dataset.value);
        else if (f.type === "multipick") out[f.name] = [...form.querySelectorAll(`[data-mp="${f.name}"] .mp-list input:checked`)].map((b) => b.value);
        else if (f.multiple) out[f.name] = [...el.selectedOptions].map((o) => o.value);
        else out[f.name] = el.value;
      }
      return out;
    };
    return new Promise((resolve) => {
      const close = (value) => {
        backdrop.remove();
        if (previous && previous.focus) previous.focus();
        resolve(value);
      };
      form.querySelector("[data-cancel]").onclick = () => close(null);
      backdrop.addEventListener("keydown", (e) => {
        if (e.key === "Escape") close(null);
      });
      form.onsubmit = async (event) => {
        event.preventDefault();
        const values = read();
        const missing = fields.filter((f) => f.required && !["checkbox", "image", "chips", "multipick"].includes(f.type) && !String(values[f.name] ?? "").trim());
        form.querySelectorAll(".field-message").forEach((m) => {
          m.hidden = true;
          m.textContent = "";
        });
        if (missing.length) {
          for (const f of missing) {
            const msg = form.elements[f.name].closest(".field").querySelector(".field-message");
            msg.textContent = `${f.label} is required`;
            msg.hidden = false;
          }
          form.elements[missing[0].name].focus();
          return;
        }
        const failed = fields.filter((f) => f.check && runCheck(f));
        const pickMissing = fields.filter((f) => f.required && ["chips", "multipick"].includes(f.type) && !values[f.name].length);
        for (const f of pickMissing) {
          const msg = form.querySelector(`[data-${f.type === "chips" ? "chips" : "mp"}="${f.name}"]`).closest(".field").querySelector(".field-message");
          msg.textContent = `Choose at least one ${f.label.toLowerCase().replace(/s$/, "")}`;
          msg.hidden = false;
        }
        if (failed.length || pickMissing.length) {
          if (failed.length) form.elements[failed[0].name].focus();
          return;
        }
        const button = form.querySelector("button[type=submit]");
        try {
          await busy(button, async () => {
            if (onSubmit) await onSubmit(values);
          });
          close(values);
        } catch (error) {
          const box = form.querySelector("[data-form-error]");
          box.textContent = error.message || "Could not save.";
          box.hidden = false;
          for (const [name, message] of Object.entries(error.errors || {})) {
            const el = form.elements[name];
            if (!el) continue;
            const msg = el.closest(".field").querySelector(".field-message");
            msg.textContent = message;
            msg.hidden = false;
          }
        }
      };
    });
  }

  // Read-only modal with trusted HTML (callers escape their data). Resolves when closed.
  function infoModal(title, html, { wide = true } = {}) {
    const backdrop = document.createElement("div");
    backdrop.className = "modal-backdrop";
    backdrop.innerHTML = `<section class="modal${wide ? " wide" : ""}" role="dialog" aria-modal="true" aria-label="${esc(title)}"><div class="modal-header spread"><h2></h2><button class="btn ghost small" type="button" data-close>Close</button></div><div class="modal-body"></div></section>`;
    backdrop.querySelector("h2").textContent = title;
    backdrop.querySelector(".modal-body").innerHTML = html;
    document.body.appendChild(backdrop);
    const previous = document.activeElement;
    const closeBtn = backdrop.querySelector("[data-close]");
    closeBtn.focus();
    return new Promise((resolve) => {
      // Escape closes the window even when focus has left it (e.g. after clicking a switch label).
      const onKey = (e) => e.key === "Escape" && backdrop.isConnected && document.querySelector(".modal-backdrop:last-of-type") === backdrop && close();
      const close = () => {
        document.removeEventListener("keydown", onKey);
        backdrop.remove();
        if (previous && previous.focus) previous.focus();
        resolve();
      };
      closeBtn.onclick = close;
      backdrop.addEventListener("click", (e) => e.target === backdrop && close());
      document.addEventListener("keydown", onKey);
      backdrop.modalBody = backdrop.querySelector(".modal-body");
      infoModal.current = backdrop;
    });
  }

  function confirmDialog(title, message, confirmLabel = "Confirm", danger = false) {
    return openModal({ title, message, confirmLabel, danger });
  }

  // Opens an authenticated file in a new tab (the token is never put in a URL).
  async function openProtectedFile(url, { download = false, fileName = "document" } = {}) {
    const tab = download ? null : window.open("", "_blank");
    try {
      const res = await fetch(url + (download ? (url.includes("?") ? "&" : "?") + "download=1" : ""), { headers: { Authorization: "Bearer " + getToken() } });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Could not open the file.");
      }
      const blobUrl = URL.createObjectURL(await res.blob());
      if (tab) tab.location.href = blobUrl;
      else {
        const a = document.createElement("a");
        a.href = blobUrl;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        a.remove();
      }
      setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
    } catch (error) {
      if (tab) tab.close();
      showToast(error.message, "error");
    }
  }

  async function protectedBlobUrl(url) {
    const res = await fetch(url, { headers: { Authorization: "Bearer " + getToken() } });
    if (!res.ok) throw new Error("Could not load the file preview.");
    return { url: URL.createObjectURL(await res.blob()), type: res.headers.get("content-type") || "" };
  }

  function pager(container, { page, pages, total }, onPage) {
    container.innerHTML = `<span>${total} result${total === 1 ? "" : "s"} · page ${page} of ${pages}</span><span class="cluster"><button class="btn ghost small" type="button" data-p="prev" ${page <= 1 ? "disabled" : ""}>Previous</button><button class="btn secondary small" type="button" data-p="next" ${page >= pages ? "disabled" : ""}>Next</button></span>`;
    container.querySelector('[data-p="prev"]').onclick = () => onPage(page - 1);
    container.querySelector('[data-p="next"]').onclick = () => onPage(page + 1);
  }

  function relativeDays(days) {
    if (days === 0) return "today";
    if (days === 1) return "1 day left";
    if (days > 1) return `${days} days left`;
    return days === -1 ? "1 day ago" : `${-days} days ago`;
  }

  // Result of the optional AI document check (documents.ai_status), for applicants and officers.
  const AI_LABELS = {
    passed: ["AI: looks right", "ai-ok"],
    mismatch: ["AI: may be the wrong document", "ai-bad"],
    unreadable: ["AI: hard to read", "ai-bad"],
    wrong_person: ["AI: name does not match the profile", "ai-bad"],
    unsure: ["AI: not sure", "ai-warn"],
    error: ["AI check did not run", "ai-off"],
    skipped: ["AI check skipped", "ai-off"],
    off: ["AI check off", "ai-off"],
  };
  function aiBadge(ai) {
    if (!ai) return "";
    // Accepts { status, reason, detected, overridden } or a document row with ai_* columns.
    const row = "ai_status" in ai;
    const status = row ? ai.ai_status : ai.status;
    if (!status) return "";
    const [label, cls] = AI_LABELS[status] || [status, "ai-off"];
    const reason = (row ? ai.ai_reason : ai.reason) || "";
    const detected = (row ? ai.ai_detected : ai.detected) || "";
    const overridden = row ? ai.ai_overridden : ai.overridden;
    const auto = row ? ai.ai_auto_decided : ai.auto_approved;
    if (status === "passed" && auto) {
      return `<span class="ai-badge ai-ok" title="${esc([detected && `Looks like: ${detected}`, reason, "Approved automatically; an officer can change this."].filter(Boolean).join(" "))}">✓ Approved by AI check</span>`;
    }
    const title = [detected && `Looks like: ${detected}`, reason, overridden ? "The applicant uploaded it anyway." : ""].filter(Boolean).join(" ");
    return `<span class="ai-badge ${cls}" title="${esc(title)}">${esc(label)}${overridden ? " · uploaded anyway" : ""}</span>`;
  }

  window.UI = { aiBadge, esc, fmtDate, fmtDateTime, fmtSize, badge, appBadge, docBadge, untBadge, loading, empty, errorBox, busy, router, formModal, infoModal, confirmDialog, openProtectedFile, protectedBlobUrl, pager, relativeDays, parseStamp };
})();

// A number field never changes its value on mouse-wheel / trackpad scroll: the field loses focus and the page scrolls instead.
document.addEventListener("wheel", (e) => {
  const el = e.target;
  if (el instanceof HTMLInputElement && el.type === "number" && el === document.activeElement) el.blur();
}, { passive: true });
