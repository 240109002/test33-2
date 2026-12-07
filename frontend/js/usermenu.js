/* Account dropdown in the top-right corner. Used by every signed-in page.
   Add <div class="shell-header-user user-menu" data-user-menu></div> to the header and load this script after api.js. */
(function () {
  const MENUS = {
    applicant: [
      { label: "My application", href: "dashboard.html#/overview" },
      { label: "Profile", href: "account.html#/profile" },
      "---",
      { label: "Notifications", href: "dashboard.html#/notifications" },
      { label: "Deadlines", href: "dashboard.html#/deadlines" },
      { label: "Application summary", href: "dashboard.html#/application" },
      "---",
      { label: "Help & FAQ", href: "dashboard.html#/help" },
      "---",
      { label: "Log out", action: "logout" },
    ],
    officer: [
      { label: "Officer dashboard", href: "officer.html#/overview" },
      { label: "Profile", href: "account.html#/profile" },
      "---",
      { label: "Log out", action: "logout" },
    ],
    admin: [
      { label: "Admin dashboard", href: "admin.html#/faculties" },
      { label: "Profile", href: "account.html#/profile" },
      "---",
      { label: "Programs & rules", href: "admin.html#/programs" },
      { label: "Settings", href: "admin.html#/settings" },
      "---",
      { label: "Log out", action: "logout" },
    ],
  };

  const INFO_ICON = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><circle cx="8" cy="8" r="6.3"/><path d="M8 7.2v4M8 4.8v.1" stroke-linecap="round"/></svg>';
  const CARET = '<svg class="caret" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const MOON = '<svg class="icon-moon" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z"/></svg>';
  const SUN = '<svg class="icon-sun" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.6 4.6 6 6M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4"/></svg>';
  const ROLE_NAMES = { applicant: "Applicant", officer: "Admission officer", admin: "Administrator" };

  function esc(value) {
    return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" }[c]));
  }

  // Only the last 4 digits are ever shown in the menu.
  function maskIin(iin) {
    const digits = String(iin || "").replace(/\D/g, "");
    return digits ? "•".repeat(Math.max(0, digits.length - 4)) + digits.slice(-4) : "";
  }

  function initialOf(user) {
    const source = (user.first_name || user.display_name || user.full_name || user.email || "?").trim();
    return source.charAt(0).toUpperCase();
  }

  /* ---- Theme: one button next to the account menu (moon = switch to dark, sun = switch to light) ---- */
  function currentTheme() {
    return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
  }
  function themeLabel() {
    return currentTheme() === "dark" ? "Switch to light theme" : "Switch to dark theme";
  }
  function mountThemeToggle(host) {
    if (host.previousElementSibling && host.previousElementSibling.classList.contains("theme-toggle")) return;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "theme-toggle";
    button.innerHTML = MOON + SUN;
    const sync = () => {
      button.setAttribute("aria-label", themeLabel());
      button.title = themeLabel();
    };
    sync();
    button.addEventListener("click", async () => {
      const theme = currentTheme() === "dark" ? "light" : "dark";
      if (window.SiteMotion) SiteMotion.themeSwitch(button);
      const prefs = { ...getPrefs(), theme };
      savePrefsLocally(prefs);
      sync();
      // Saved on the account so every device opens in the same theme; the local copy applies at once.
      try { await api("/profile/preferences", { method: "PUT", body: JSON.stringify({ theme }) }); } catch { /* stays applied locally */ }
    });
    host.parentNode.insertBefore(button, host);
    window.addEventListener("prefs-applied", sync);
  }

  /* ---- Profile photo: fetched with the session token (it is never public) and shown as an object URL ---- */
  let avatarUrl = null;
  let avatarKey = null;
  let avatarPromise = Promise.resolve(null);
  // Same photo version: every caller shares one request.
  function loadAvatar(profile) {
    const key = profile && profile.has_avatar ? `${profile.id}:${profile.avatar_version}` : null;
    if (key === avatarKey) return avatarPromise;
    avatarKey = key;
    avatarPromise = (async () => {
      let url = null;
      if (key) {
        try {
          const res = await fetch(API + "/profile/avatar", { headers: { Authorization: "Bearer " + getToken() } });
          if (res.ok) url = URL.createObjectURL(await res.blob());
        } catch { /* initials stay */ }
      }
      if (key !== avatarKey) return avatarUrl; // a newer photo was requested meanwhile
      if (avatarUrl) URL.revokeObjectURL(avatarUrl);
      avatarUrl = url;
      return url;
    })();
    return avatarPromise;
  }
  function paintAvatar(el, url, initial) {
    if (!el) return;
    el.classList.toggle("has-photo", Boolean(url));
    el.innerHTML = url ? `<img src="${url}" alt="">` : "";
    if (!url) el.textContent = initial;
  }

  function mount(host) {
    const user = getUser() || {};
    const items = MENUS[user.role] || MENUS.applicant;
    const uid = "userMenu" + Math.random().toString(36).slice(2, 7);

    host.innerHTML = `
      <button class="user-trigger" type="button" aria-haspopup="menu" aria-expanded="false" aria-controls="${uid}">
        <span class="user-name"></span>
        <span class="avatar" aria-hidden="true"></span>
        ${CARET}
        <span class="sr-only">Account menu</span>
      </button>
      <div class="user-panel" id="${uid}" role="menu" aria-label="Account menu" hidden>
        <div class="user-panel-head">
          <strong data-um="name"></strong>
          <span class="user-email" data-um="email"></span>
          <div class="user-panel-id" title="IIN (masked)">${INFO_ICON}<span>IIN <span data-um="iin"></span></span></div>
        </div>
        <hr role="separator">
        ${items.map((item) => item === "---"
          ? '<hr role="separator">'
          : item.action
            ? `<a role="menuitem" href="#" data-action="${item.action}">${esc(item.label)}</a>`
            : `<a role="menuitem" href="${item.href}">${esc(item.label)}</a>`).join("")}
      </div>`;

    const trigger = host.querySelector(".user-trigger");
    const panel = host.querySelector(".user-panel");
    const links = () => [...panel.querySelectorAll('[role="menuitem"]')];

    function render(profile) {
      const name = profile.display_name || [profile.first_name, profile.last_name].filter(Boolean).join(" ") || profile.full_name || ROLE_NAMES[profile.role] || "Account";
      host.querySelector(".user-name").textContent = name;
      paintAvatar(host.querySelector(".avatar"), avatarUrl, initialOf(profile));
      if (profile.has_avatar !== undefined) loadAvatar(profile).then((url) => paintAvatar(host.querySelector(".avatar"), url, initialOf(profile)));
      host.querySelector('[data-um="name"]').textContent = name;
      host.querySelector('[data-um="email"]').textContent = profile.email || "";
      const masked = profile.iin_masked || maskIin(profile.iin);
      host.querySelector('[data-um="iin"]').textContent = masked;
      host.querySelector(".user-panel-id").hidden = !masked;
    }

    function markCurrent() {
      const here = location.pathname.split("/").pop() || "index.html";
      links().forEach((link) => {
        const href = link.getAttribute("href") || "";
        const [file, hash = ""] = href.split("#");
        const current = file === here && (hash ? location.hash === "#" + hash : true);
        if (current && hash) link.setAttribute("aria-current", "page"); else link.removeAttribute("aria-current");
      });
    }

    function open() {
      markCurrent();
      panel.hidden = false;
      trigger.setAttribute("aria-expanded", "true");
    }
    function close(returnFocus) {
      panel.hidden = true;
      trigger.setAttribute("aria-expanded", "false");
      if (returnFocus) trigger.focus();
    }

    trigger.addEventListener("click", () => (panel.hidden ? open() : close(false)));
    trigger.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !panel.hidden) { event.preventDefault(); close(true); return; }
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        open();
        const list = links();
        (event.key === "ArrowUp" ? list[list.length - 1] : list[0]).focus();
      }
    });

    panel.addEventListener("keydown", (event) => {
      const list = links();
      const index = list.indexOf(document.activeElement);
      if (event.key === "Escape") { event.preventDefault(); close(true); }
      else if (event.key === "ArrowDown") { event.preventDefault(); list[(index + 1) % list.length].focus(); }
      else if (event.key === "ArrowUp") { event.preventDefault(); list[(index - 1 + list.length) % list.length].focus(); }
      else if (event.key === "Home") { event.preventDefault(); list[0].focus(); }
      else if (event.key === "End") { event.preventDefault(); list[list.length - 1].focus(); }
      else if (event.key === "Tab") close(false);
    });

    panel.addEventListener("click", (event) => {
      const link = event.target.closest("a[role=menuitem]");
      if (!link) return;
      if (link.dataset.action === "logout") { event.preventDefault(); logout(); return; }
      close(false);
    });
    document.addEventListener("click", (event) => { if (!host.contains(event.target)) close(false); });
    window.addEventListener("hashchange", () => close(false));
    window.addEventListener("blur", () => close(false));

    mountThemeToggle(host);
    render(user);

    // Refresh from the server so a changed name or email shows up everywhere.
    if (getToken()) {
      api("/profile").then((profile) => {
        render(profile);
        setSession(getToken(), { ...user, full_name: profile.full_name, first_name: profile.first_name, last_name: profile.last_name, display_name: profile.display_name, email: profile.email, phone: profile.phone, iin: profile.iin, role: profile.role });
        if (profile.preferences) savePrefsLocally(profile.preferences);
        host._profile = profile;
        window.dispatchEvent(new CustomEvent("profile-loaded", { detail: profile }));
      }).catch(() => {});
    }
    host.update = render;
  }

  function init() { document.querySelectorAll("[data-user-menu]").forEach(mount); }
  window.UserMenu = {
    init,
    loadAvatar,
    paintAvatar,
    update(profile) { document.querySelectorAll("[data-user-menu]").forEach((host) => host.update && host.update(profile)); },
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
