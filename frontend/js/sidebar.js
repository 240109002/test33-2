/* Sidebar behaviour shared by the applicant, officer and admin portals.
   - Fills <span class="nav-icon" data-icon="..."> with a line icon.
   - Desktop: the sidebar is always open with labels (no hover animation).
   - Groups (.nav-group) open and close their submenu; the group of the current page opens by itself.
   - Phones: the existing menu button (ui.js) opens the panel; a backdrop tap or Escape closes it. */
(function () {
  const P = {
    award: '<circle cx="12" cy="9" r="6"/><path d="m8.5 14-1.5 7 5-3 5 3-1.5-7"/>',
    home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M10 21v-6h4v6"/>',
    file: '<path d="M14 3H6v18h12V7z"/><path d="M14 3v4h4"/><path d="M9 13h6M9 17h6"/>',
    chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
    layers: '<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/>',
    building: '<path d="M4 21V8l8-5 8 5v13"/><path d="M9 21v-6h6v6M9 11h.01M15 11h.01"/>',
    book: '<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z"/><path d="M4 19V5"/>',
    check: '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
    send: '<path d="M21 3 10 14"/><path d="M21 3 14 21l-4-7-7-4z"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 21h4"/>',
    bed: '<path d="M3 18V7M21 18v-5a3 3 0 0 0-3-3H10v8M3 14h18"/><circle cx="6.5" cy="11" r="1.5"/>',
    help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .9-1 1.7M12 17h.01"/>',
    language: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
    chat: '<path d="M4 5h16v11H9l-5 4z"/><path d="M8 9h8M8 12h5"/>',
    inbox: '<path d="M3 13h5l1 3h6l1-3h5"/><path d="M5 5h14l2 8v6H3v-6z"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6 6 0 0 1 3.5 6"/>',
    key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 9-9M17 6l3 3"/>',
    list: '<path d="M9 6h12M9 12h12M9 18h12M4 6h.01M4 12h.01M4 18h.01"/>',
    megaphone: '<path d="M3 11v2a1 1 0 0 0 1 1h3l6 4V6L7 10H4a1 1 0 0 0-1 1z"/><path d="M17 9a4 4 0 0 1 0 6"/>',
    grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
    shield: '<path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z"/>',
  };
  const svg = (name) => `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">${P[name] || P.list}</svg>`;
  // Pages can fill icons they render later (e.g. admin cards).
  window.Sidebar = { icons: (root) => root.querySelectorAll(".nav-icon[data-icon]").forEach((el) => (el.innerHTML = svg(el.dataset.icon))) };
  const CARET = '<svg class="nav-caret" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';

  function init() {
    const shell = document.querySelector(".dashboard-shell");
    const sidebar = document.querySelector(".shell-sidebar");
    if (!shell || !sidebar) return;
    sidebar.querySelectorAll(".nav-icon[data-icon]").forEach((el) => (el.innerHTML = svg(el.dataset.icon)));

    // Groups
    const groups = [...sidebar.querySelectorAll(".nav-group")];
    for (const group of groups) {
      const button = group.querySelector(".nav-group-toggle");
      const sub = group.querySelector(".nav-sub");
      button.insertAdjacentHTML("beforeend", CARET);
      const set = (open) => {
        group.classList.toggle("open", open);
        button.setAttribute("aria-expanded", String(open));
        sub.hidden = !open;
      };
      button.addEventListener("click", () => set(!group.classList.contains("open")));
      group._set = set;
    }
    const syncGroups = () => {
      for (const group of groups) {
        const active = Boolean(group.querySelector(".nav-sub a.active"));
        group.classList.toggle("has-active", active);
        if (active) group._set(true);
      }
    };
    // The router marks links active after hash changes; follow it.
    new MutationObserver(syncGroups).observe(sidebar, { subtree: true, attributes: true, attributeFilter: ["class"] });
    syncGroups();

    const wide = window.matchMedia("(min-width: 768px)");

    // Phones: backdrop and Escape close the panel opened by the menu button.
    const toggle = document.getElementById("shellMenuToggle");
    const backdrop = document.createElement("div");
    backdrop.className = "sidebar-backdrop";
    sidebar.after(backdrop);
    const close = () => {
      if (!sidebar.classList.contains("open")) return;
      sidebar.classList.remove("open");
      if (toggle) { toggle.setAttribute("aria-expanded", "false"); toggle.focus(); }
    };
    backdrop.addEventListener("click", close);
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      if (sidebar.classList.contains("open")) close();
    });
    sidebar.addEventListener("click", (e) => { if (!wide.matches && e.target.closest("a[href]")) close(); });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
