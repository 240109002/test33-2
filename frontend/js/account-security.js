// Profile page: change the email with a code sent to the new address, and see / end signed-in devices.
// Everything here goes through the API; nothing is stored in the browser except the session token.
(function () {
  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[c]);
  const parseStamp = (s) => (s ? new Date(String(s).replace(" ", "T") + "Z") : null);

  function timeAgo(stamp) {
    const date = parseStamp(stamp);
    if (!date) return "—";
    const sec = Math.max(0, Math.round((Date.now() - date.getTime()) / 1000));
    if (sec < 90) return "Active now";
    const min = Math.round(sec / 60);
    if (min < 60) return `Last active ${min} min ago`;
    const h = Math.round(min / 60);
    if (h < 24) return `Last active ${h} h ago`;
    return `Last active ${date.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`;
  }
  const when = (stamp) => {
    const date = parseStamp(stamp);
    return date ? date.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—";
  };

  // A dialog in the site's modal style. Closes with Esc, × or a click outside; keeps focus inside.
  function dialog({ title, wide = false, onClose }) {
    const backdrop = document.createElement("div");
    backdrop.className = "modal-backdrop";
    backdrop.setAttribute("role", "presentation");
    backdrop.innerHTML = `<section class="modal security-dialog${wide ? " wide" : ""}" role="dialog" aria-modal="true" aria-labelledby="secTitle">
      <div class="modal-header spread"><h2 id="secTitle"></h2><button class="modal-close" type="button" aria-label="Close">&times;</button></div>
      <div class="modal-body"></div></section>`;
    backdrop.querySelector("#secTitle").textContent = title;
    const modal = backdrop.querySelector(".modal");
    const body = backdrop.querySelector(".modal-body");
    const previous = document.activeElement;
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      backdrop.remove();
      document.body.classList.remove("modal-open");
      if (onClose) onClose();
      if (previous && previous.focus) previous.focus();
    };
    backdrop.querySelector(".modal-close").onclick = close;
    backdrop.addEventListener("mousedown", (e) => { if (e.target === backdrop) close(); });
    backdrop.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { e.stopPropagation(); close(); }
      if (e.key !== "Tab") return;
      const items = [...modal.querySelectorAll("button, input, a[href]")].filter((el) => !el.disabled && el.offsetParent);
      if (!items.length) return;
      const first = items[0], last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    });
    document.body.appendChild(backdrop);
    document.body.classList.add("modal-open");
    return { backdrop, modal, body, close, setTitle: (t) => (backdrop.querySelector("#secTitle").textContent = t) };
  }

  /* ---------------- Email change ---------------- */
  function openEmailChange({ profile, onChanged }) {
    if (!profile.email_change_available) {
      const d = dialog({ title: "Change email" });
      d.body.innerHTML = `<p>Email sending is not set up on this server, so a new address cannot be confirmed with a code. Please ask the admissions office to change your email.</p>
        <div class="modal-actions"><button class="btn" type="button" data-close>OK</button></div>`;
      d.body.querySelector("[data-close]").onclick = d.close;
      d.body.querySelector("[data-close]").focus();
      return;
    }
    let countdown = null;
    let target = profile.pending_email ? profile.pending_email.email : "";
    let password = ""; // kept only while this window is open, to send the code again
    const d = dialog({ title: "Change email", onClose: () => clearInterval(countdown) });

    function requestStep(prefill = "") {
      clearInterval(countdown);
      d.setTitle("Change email");
      d.body.innerHTML = `
        <form id="emailRequest" novalidate>
          <p class="security-lead">Your email now: <strong>${esc(profile.email)}</strong>. We will send a 6-digit code to the new address; the email changes only after you enter it.</p>
          <div class="field"><label for="newEmail">New email</label><input id="newEmail" name="new_email" type="email" autocomplete="email" placeholder="name@example.com"><div class="field-message" hidden></div><span class="field-check" aria-hidden="true"></span></div>
          <div class="field"><label for="emailPassword">Current password</label><input id="emailPassword" name="password" type="password" autocomplete="current-password"><span class="field-hint">To make sure it is you.</span><div class="field-message" hidden></div><span class="field-check" aria-hidden="true"></span></div>
          <div class="modal-actions"><button class="btn ghost" type="button" data-cancel>Cancel</button><button class="btn" type="submit">Send code</button></div>
        </form>`;
      const form = d.body.querySelector("form");
      const validation = Validation.setupFormValidation(form, {
        new_email: (v) => Validation.email(v) || (String(v).trim().toLowerCase() === String(profile.email).toLowerCase() ? "This is already your email" : ""),
        password: (v) => (v ? "" : "Enter your current password"),
      });
      form.new_email.value = prefill;
      d.body.querySelector("[data-cancel]").onclick = d.close;
      (prefill ? form.password : form.new_email).focus();
      form.onsubmit = async (event) => {
        event.preventDefault();
        if (!validation.validateAll()) return;
        const button = form.querySelector("button[type=submit]");
        button.disabled = true;
        try {
          const res = await api("/profile/email", { method: "POST", body: JSON.stringify({ new_email: form.new_email.value.trim(), password: form.password.value }) });
          target = res.pending_email.email;
          password = form.password.value;
          profile.pending_email = res.pending_email;
          onChanged(profile, { quiet: true });
          codeStep(true);
        } catch (error) {
          if (error.errors && Object.keys(error.errors).length) validation.setServerErrors(error.errors);
          else showToast(error.message, "error");
          button.disabled = false;
        }
      };
    }

    function codeStep(justSent) {
      d.setTitle("Confirm your new email");
      d.body.innerHTML = `
        <form id="emailConfirm" novalidate>
          <div class="sent-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg></div>
          <p class="security-lead center">${justSent ? "We sent" : "We have sent"} a 6-digit code to <strong>${esc(target)}</strong>. Enter it below. It works for 15 minutes; check the Spam folder too.</p>
          <div class="field code-field"><label for="emailCode">Code from the email</label><input id="emailCode" name="code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="7" placeholder="000000"><div class="field-message" hidden></div><span class="field-check" aria-hidden="true"></span></div>
          <button class="btn" type="submit" style="width:100%">Confirm new email</button>
          <div class="sent-actions">
            <button class="btn secondary" type="button" data-resend>Send again</button>
            <button class="btn ghost" type="button" data-other>Use another address</button>
          </div>
          <p class="security-foot"><button class="btn ghost small" type="button" data-cancel-change>Cancel the change</button></p>
        </form>`;
      const form = d.body.querySelector("form");
      const input = form.code;
      const digits = (v) => String(v || "").replace(/\D/g, "");
      const validation = Validation.setupFormValidation(form, { code: (v) => (digits(v).length === 6 ? "" : "Enter the 6-digit code from the email") });
      input.addEventListener("input", () => {
        const n = digits(input.value).slice(0, 6);
        input.value = n.length > 3 ? `${n.slice(0, 3)} ${n.slice(3)}` : n;
      });
      input.focus();
      const resend = form.querySelector("[data-resend]");
      const startCountdown = (seconds) => {
        clearInterval(countdown);
        let left = seconds;
        const tick = () => {
          resend.disabled = left > 0;
          resend.textContent = left > 0 ? `Send again in ${left} s` : "Send again";
          if (left <= 0) clearInterval(countdown);
          left -= 1;
        };
        tick();
        countdown = setInterval(tick, 1000);
      };
      if (justSent) startCountdown(60);
      resend.onclick = async () => {
        // Sending again needs the password; after a page reload we no longer have it.
        if (!password) return requestStep(target);
        resend.disabled = true;
        try {
          await api("/profile/email", { method: "POST", body: JSON.stringify({ new_email: target, password }) });
          showToast("A new code was sent. The old code no longer works.", "success");
          startCountdown(60);
        } catch (error) {
          showToast(error.message, "error");
          resend.disabled = false;
        }
      };
      form.querySelector("[data-other]").onclick = () => requestStep("");
      form.querySelector("[data-cancel-change]").onclick = async () => {
        try {
          await api("/profile/email", { method: "DELETE" });
          profile.pending_email = null;
          onChanged(profile, { quiet: true });
          showToast("Email change cancelled. Your email stays the same.", "info");
          d.close();
        } catch (error) {
          showToast(error.message, "error");
        }
      };
      form.onsubmit = async (event) => {
        event.preventDefault();
        if (!validation.validateAll()) return;
        const button = form.querySelector("button[type=submit]");
        button.disabled = true;
        try {
          const updated = await api("/profile/email/confirm", { method: "POST", body: JSON.stringify({ code: digits(input.value) }) });
          clearInterval(countdown);
          onChanged(updated, {});
          d.setTitle("Email changed");
          d.body.innerHTML = `<div class="sent-body"><div class="sent-icon done" aria-hidden="true"><svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg></div>
            <p class="security-lead center">Your email is now <strong>${esc(updated.email)}</strong>. Use it to log in; notifications and password reset codes go there. We let your old address know.</p>
            <div class="modal-actions center"><button class="btn" type="button" data-close>Done</button></div></div>`;
          d.body.querySelector("[data-close]").onclick = d.close;
          d.body.querySelector("[data-close]").focus();
          if (window.SiteMotion) SiteMotion.pop(d.body.querySelector(".sent-icon"));
        } catch (error) {
          validation.setServerErrors({ code: error.message });
          button.disabled = false;
        }
      };
    }

    if (target) codeStep(false);
    else requestStep("");
  }

  /* ---------------- Signed-in devices ---------------- */
  const ICONS = {
    phone: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="7" y="2.5" width="10" height="19" rx="2.2"/><path d="M11 18.5h2"/></svg>',
    computer: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4.5" width="18" height="12" rx="1.8"/><path d="M8 20h8M12 16.5V20"/></svg>',
  };
  const placeOf = (ip) => (!ip ? "" : /^(::1|127\.|::ffff:127\.)/.test(ip) ? "this computer" : ip.replace(/^::ffff:/, ""));

  async function loadSessions() {
    return api("/auth/sessions");
  }

  function openSessions({ onCount }) {
    const d = dialog({ title: "Signed-in devices", wide: true });
    async function render() {
      d.body.innerHTML = `<p class="security-lead">Loading…</p>`;
      let data;
      try {
        data = await loadSessions();
      } catch (error) {
        d.body.innerHTML = `<p class="security-lead">${esc(error.message)}</p>`;
        return;
      }
      onCount(data);
      const others = data.sessions.filter((s) => !s.current);
      const rows = data.sessions
        .map(
          (s) => `<li class="session-row${s.current ? " current" : ""}">
            <span class="session-icon">${s.mobile ? ICONS.phone : ICONS.computer}</span>
            <span class="session-text">
              <span class="session-name">${esc(s.device)}${s.current ? ' <span class="badge badge-approved">This device</span>' : ""}</span>
              <span class="session-meta">${s.current ? "Active now" : esc(timeAgo(s.last_active_at))}${placeOf(s.ip) ? ` · ${esc(placeOf(s.ip))}` : ""} · Signed in ${esc(when(s.signed_in_at))}</span>
            </span>
            ${s.current ? "" : `<button class="btn secondary small" type="button" data-end="${s.id}">Sign out</button>`}
          </li>`
        )
        .join("");
      d.body.innerHTML = `
        <p class="security-lead">These devices are signed in to your account. If you do not recognise one, sign it out and change your password.</p>
        ${data.current_tracked ? "" : '<p class="banner info-banner">This device signed in before devices were listed, so it is not shown. Log out and in again to see it here.</p>'}
        <ul class="session-list">${rows || '<li class="session-row"><span class="session-text">No other devices.</span></li>'}</ul>
        <div class="modal-actions spread"><span class="muted small">${others.length ? `${others.length} other device${others.length === 1 ? "" : "s"}` : "No other devices are signed in."}</span>
          <span class="cluster"><button class="btn ghost" type="button" data-close>Close</button><button class="btn danger" type="button" data-all ${others.length ? "" : "disabled"}>Sign out of all other devices</button></span></div>`;
      if (window.SiteMotion) SiteMotion.enter(d.body.querySelectorAll(".session-row"), { y: 8, step: 50, duration: 360 });
      d.body.querySelector("[data-close]").onclick = d.close;
      d.body.querySelectorAll("[data-end]").forEach((button) => {
        button.onclick = async () => {
          button.disabled = true;
          try {
            await api(`/auth/sessions/${button.dataset.end}`, { method: "DELETE" });
            showToast("That device is signed out.", "success");
          } catch (error) {
            showToast(error.message, "error");
          }
          render();
        };
      });
      d.body.querySelector("[data-all]").onclick = async () => {
        const ok = await openModal({
          title: "Sign out of all other devices?",
          message: `${others.length} other device${others.length === 1 ? "" : "s"} will be signed out at once. You stay signed in here.`,
          confirmLabel: "Sign them out",
          danger: true,
        });
        if (!ok) return;
        try {
          const res = await api("/auth/sessions/sign-out-others", { method: "POST" });
          if (res.token) setSession(res.token, getUser());
          showToast(res.ended ? `Signed out of ${res.ended} other device${res.ended === 1 ? "" : "s"}.` : "No other devices were signed in.", "success");
        } catch (error) {
          showToast(error.message, "error");
        }
        render();
      };
    }
    render();
  }

  window.AccountSecurity = { openEmailChange, openSessions, loadSessions };
})();
