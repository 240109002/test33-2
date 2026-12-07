const API = "/api";

function getToken() { return localStorage.getItem("token"); }
function getUser() {
  try { return JSON.parse(localStorage.getItem("user") || "null"); }
  catch { localStorage.removeItem("user"); return null; }
}
function setSession(token, user) {
  localStorage.setItem("token", token);
  localStorage.setItem("user", JSON.stringify(user));
}
function clearSession() {
  localStorage.removeItem("token");
  localStorage.removeItem("user");
  localStorage.removeItem("prefs");
}
// Server-side logout revokes the token on every device, then the local session is cleared.
async function logout() {
  const token = getToken();
  if (token) {
    try { await fetch(API + "/auth/logout", { method: "POST", headers: { Authorization: "Bearer " + token } }); } catch { /* offline: still clear locally */ }
  }
  clearSession();
  location.href = "/index.html";
}
const HOME_BY_ROLE = { applicant: "/dashboard.html", officer: "/officer.html", admin: "/admin.html" };
// Redirects to the login page without a session, and to the user's own home page when the
// page is meant for other roles. The server enforces the same rules on every API call.
function requireLogin(...roles) {
  const user = getUser();
  if (!getToken() || !user) { location.replace("/login.html"); return false; }
  if (roles.length && !roles.includes(user.role)) { location.replace(HOME_BY_ROLE[user.role] || "/login.html"); return false; }
  return true;
}

function showToast(message, type = "info") {
  let region = document.querySelector(".toast-region");
  if (!region) {
    region = document.createElement("div");
    region.className = "toast-region";
    region.setAttribute("aria-live", "polite");
    document.body.appendChild(region);
  }
  const toast = document.createElement("div");
  toast.className = `toast ${type}`;
  toast.textContent = message;
  region.appendChild(toast);
  setTimeout(() => toast.remove(), 4500);
}

function openModal({ title, message, inputLabel, initialValue = "", confirmLabel = "Confirm", cancelLabel = "Cancel", danger = false }) {
  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop";
  backdrop.setAttribute("role", "presentation");
  const modal = document.createElement("section");
  modal.className = "modal";
  modal.setAttribute("role", "dialog");
  modal.setAttribute("aria-modal", "true");
  modal.setAttribute("aria-labelledby", "modalTitle");
  modal.innerHTML = `<div class="modal-header"><h2 id="modalTitle"></h2></div><div class="modal-body"><p id="modalMessage"></p></div><div class="modal-footer"><button class="btn ghost" type="button" data-modal-cancel>Cancel</button><button class="btn ${danger ? "danger" : ""}" type="button" data-modal-confirm></button></div>`;
  modal.querySelector("#modalTitle").textContent = title;
  modal.querySelector("#modalMessage").textContent = message;
  modal.querySelector("[data-modal-confirm]").textContent = confirmLabel;
  modal.querySelector("[data-modal-cancel]").textContent = cancelLabel;
  if (inputLabel) {
    const body = modal.querySelector(".modal-body");
    const label = document.createElement("label");
    label.className = "field";
    label.innerHTML = `<span>${inputLabel}</span><input data-modal-input autocomplete="off">`;
    body.appendChild(label);
    label.querySelector("input").value = initialValue;
  }
  backdrop.appendChild(modal);
  document.body.appendChild(backdrop);
  const focusTarget = modal.querySelector("[data-modal-input]") || modal.querySelector("[data-modal-cancel]");
  const previousFocus = document.activeElement;
  focusTarget.focus();
  return new Promise((resolve) => {
    let closed = false;
    const getFocusable = () => [...modal.querySelectorAll("button, input, [href], select, textarea")].filter((element) => !element.disabled);
    const close = (value) => {
      if (closed) return;
      closed = true;
      backdrop.remove();
      if (previousFocus && typeof previousFocus.focus === "function") previousFocus.focus();
      resolve(value);
    };
    modal.querySelector("[data-modal-cancel]").onclick = () => close(null);
    modal.querySelector("[data-modal-confirm]").onclick = () => close(modal.querySelector("[data-modal-input]")?.value ?? true);
    backdrop.addEventListener("click", (event) => { if (event.target === backdrop) close(null); });
    backdrop.addEventListener("keydown", (event) => {
      if (event.key === "Escape") return close(null);
      if (event.key !== "Tab") return;
      const focusable = getFocusable();
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    });
  });
}

function showPromptModal(title, message, inputLabel, initialValue = "") {
  return openModal({ title, message, inputLabel, initialValue, confirmLabel: "Save" });
}

function initNavigation() {
  const toggle = document.querySelector(".menu-toggle");
  const nav = document.querySelector(".site-nav");
  if (!toggle || !nav) return;
  toggle.addEventListener("click", () => {
    const open = nav.classList.toggle("open");
    toggle.setAttribute("aria-expanded", String(open));
  });
  nav.addEventListener("click", (event) => {
    if (event.target.closest("a")) {
      nav.classList.remove("open");
      toggle.setAttribute("aria-expanded", "false");
    }
  });
}

async function api(path, options = {}) {
  let res;
  try {
    res = await fetch(API + path, {
      ...options,
      headers: {
        ...(options.body instanceof FormData ? {} : { "Content-Type": "application/json" }),
        ...(getToken() ? { Authorization: "Bearer " + getToken() } : {}),
        ...(options.headers || {}),
      },
    });
  } catch (error) {
    const networkError = new Error("Network error. Please check your connection and try again.");
    networkError.code = "NETWORK_ERROR";
    throw networkError;
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && getToken() && !path.startsWith("/auth/login")) {
    clearSession();
    location.replace(data.code === "SESSION_IDLE" ? "/login.html?expired=idle" : "/login.html?expired=1");
  }
  if (!res.ok) {
    const error = new Error(data.error || "An error occurred.");
    error.status = res.status;
    error.errors = data.errors || {};
    error.data = data;
    throw error;
  }
  return data;
}

/* ---- Preferences (theme): applied on every page ---- */
const DEFAULT_PREFS = { theme: "light", text_size: "normal", start_page: "overview" };
function getPrefs() {
  try { return { ...DEFAULT_PREFS, ...(JSON.parse(localStorage.getItem("prefs") || "{}") || {}) }; }
  catch { return { ...DEFAULT_PREFS }; }
}
function applyPreferences(prefs = getPrefs()) {
  const dark = prefs.theme === "dark" || (prefs.theme === "system" && window.matchMedia && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  // Text size is no longer a setting; every page uses the normal size.
  document.documentElement.dataset.text = "normal";
  window.dispatchEvent(new Event("prefs-applied"));
}
function savePrefsLocally(prefs) {
  localStorage.setItem("prefs", JSON.stringify({ ...DEFAULT_PREFS, ...prefs }));
  applyPreferences();
}
applyPreferences();
if (window.matchMedia) matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => applyPreferences());

initNavigation();


/* ---- US2: sign out after 30 minutes without activity ----
   Any click, key press, scroll or touch counts as activity (shared across tabs through localStorage).
   Two minutes before the end a dialog offers to stay signed in. The server enforces the same limit. */
(function idleSignOut() {
  const IDLE_MS = 30 * 60 * 1000, WARN_MS = 2 * 60 * 1000, KEY = "lastActivity";
  if (!getToken() || /\/(index|login|forgot-password|help)\.html$|\/$/.test(location.pathname)) return;
  let dialog = null, lastWrite = 0;
  const now = () => Date.now();
  const read = () => { try { return Number(localStorage.getItem(KEY)) || now(); } catch { return now(); } };
  function touch() {
    if (dialog) return;
    const t = now();
    if (t - lastWrite < 5000) return;
    lastWrite = t;
    try { localStorage.setItem(KEY, String(t)); } catch { /* private mode */ }
  }
  touch();
  ["pointerdown", "keydown", "scroll", "touchstart", "wheel"].forEach((ev) => addEventListener(ev, touch, { passive: true, capture: true }));
  function closeDialog() { if (dialog) { dialog.remove(); dialog = null; } }
  function warn(msLeft) {
    if (dialog) { dialog.querySelector("[data-idle-left]").textContent = Math.max(0, Math.ceil(msLeft / 1000)); return; }
    dialog = document.createElement("div");
    dialog.className = "modal-backdrop idle-backdrop";
    dialog.innerHTML = `<section class="modal" role="alertdialog" aria-modal="true" aria-labelledby="idleTitle">
      <div class="modal-header"><h2 id="idleTitle">Are you still there?</h2></div>
      <div class="modal-body"><p>For your security you will be signed out in <strong data-idle-left>${Math.ceil(msLeft / 1000)}</strong> seconds because of inactivity.</p></div>
      <div class="modal-footer"><button class="btn ghost" type="button" data-idle-out>Log out</button><button class="btn" type="button" data-idle-stay>Stay signed in</button></div></section>`;
    document.body.appendChild(dialog);
    dialog.querySelector("[data-idle-stay]").addEventListener("click", async () => {
      closeDialog(); lastWrite = 0; touch();
      try { await api("/auth/session"); } catch { /* handled by api() */ }
    });
    dialog.querySelector("[data-idle-out]").addEventListener("click", () => logout());
    dialog.querySelector("[data-idle-stay]").focus();
  }
  setInterval(async () => {
    if (!getToken()) return;
    const left = IDLE_MS - (now() - read());
    if (left <= 0) {
      closeDialog();
      try { await fetch(API + "/auth/logout", { method: "POST", headers: { Authorization: "Bearer " + getToken() } }); } catch { /* offline */ }
      clearSession();
      location.replace("/login.html?expired=idle");
    } else if (left <= WARN_MS) warn(left);
    else closeDialog();
  }, 1000);
})();
