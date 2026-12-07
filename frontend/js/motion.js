// Site animations with two libraries served by this server (both MIT):
//   Anime.js v4 (js/vendor/anime.umd.min.js, window.anime): page entrances, windows, timelines, the document
//     check mark, counters, the notification bell and the theme switch;
//   Motion v14 (js/vendor/motion.umd.min.js, window.Motion): blocks that appear while scrolling, the scroll
//     progress line and spring feedback when a button is pressed.
// Purely visual: content is in the page before anything moves, every animation ends in the element's
// normal CSS state (inline styles are removed afterwards) and no feature waits for one. Nothing moves
// when the system setting "reduce motion" is on, or when the library did not load.
(function () {
  const lib = window.anime;
  const M = window.Motion;
  const reduce = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };
  const enabled = () => Boolean(lib && lib.animate) && !reduce.matches;
  const motionOn = () => Boolean(M && M.animate) && !reduce.matches;
  const MAX_STAGGER = 14; // later elements start together with the 14th, so long lists never feel slow
  const SKIP = "[data-no-motion], .enrollment-stepper, .toast-region, .shell-sidebar, .shell-header";
  const EASE_OUT = [0.22, 1, 0.36, 1];

  function list(targets) {
    if (!targets) return [];
    if (typeof targets === "string") return [...document.querySelectorAll(targets)];
    if (targets instanceof Element) return [targets];
    return [...targets].filter((el) => el instanceof Element);
  }

  // Runs one Anime.js animation and removes its inline styles when it ends.
  function play(targets, params) {
    const els = list(targets);
    if (!els.length || !enabled()) return null;
    const done = params.onComplete;
    try {
      return lib.animate(els, {
        ...params,
        onComplete: (anim) => {
          anim.revert();
          if (done) done();
        },
      });
    } catch (error) {
      console.warn("[motion]", error);
      return null;
    }
  }

  const stagger = (step, start = 0) => (el, i) => start + Math.min(i, MAX_STAGGER) * step;

  // Fade and lift a group of blocks into place, one after another.
  function enter(targets, { y = 12, step = 45, delay = 0, duration = 460 } = {}) {
    return play(targets, {
      opacity: { from: 0 },
      translateY: { from: y },
      duration,
      delay: stagger(step, delay),
      ease: "outCubic",
    });
  }

  // A small spring "pop" for success icons and badges.
  function pop(targets, { delay = 0 } = {}) {
    return play(targets, { scale: { from: 0.4 }, opacity: { from: 0 }, duration: 620, delay, ease: "outBack(2.2)" });
  }

  // Grow progress bars from zero to their real width.
  function bars(root) {
    const fills = list(root.querySelectorAll ? root.querySelectorAll(".bar > span") : []);
    fills.forEach((fill, i) => {
      const width = fill.style.width;
      if (!width || width === "0%") return;
      play(fill, { width: { from: "0%", to: width }, duration: 900, delay: 160 + i * 80, ease: "outExpo" });
    });
  }

  // Count numbers up, for elements marked data-count-up (their text must be a whole number).
  function countUp(root) {
    list(root.querySelectorAll ? root.querySelectorAll("[data-count-up]") : []).forEach((el) => {
      const target = Number(el.textContent.trim());
      if (!Number.isFinite(target) || target <= 0 || !enabled()) return;
      const state = { n: 0 };
      lib.animate(state, {
        n: target,
        duration: 900,
        ease: "outExpo",
        modifier: lib.utils ? lib.utils.round(0) : Math.round,
        onUpdate: () => (el.textContent = String(Math.round(state.n))),
        onComplete: () => (el.textContent = String(target)),
      });
    });
  }

  // ---------- page content after navigation ----------
  // Content rendered within a short window after the page opens or the route changes slides in.
  // Re-renders caused by the applicant's own actions (saving, filtering) stay still.
  let windowUntil = 0;
  const openWindow = (ms = 1500) => (windowUntil = performance.now() + ms);
  const inWindow = () => performance.now() < windowUntil;
  const animated = new WeakSet();

  function blocksIn(nodes) {
    const out = [];
    nodes.forEach((node) => {
      if (!(node instanceof HTMLElement) || animated.has(node)) return;
      if (node.closest(SKIP) || node.hidden) return;
      if (out.some((el) => el.contains(node))) return;
      for (let i = out.length - 1; i >= 0; i -= 1) if (node.contains(out[i])) out.splice(i, 1);
      out.push(node);
    });
    // Animate the cards of a grid one by one rather than the grid as a single block.
    const expanded = [];
    out.forEach((el) => {
      const kids = [...el.children].filter((k) => k instanceof HTMLElement && !k.hidden);
      const isGrid = kids.length > 1 && kids.length <= 40 && /grid|list|layout|cards/.test(el.className || "") && kids.every((k) => /card|item|stat|tile/.test(k.className || ""));
      expanded.push(...(isGrid ? kids : [el]));
    });
    return expanded.filter((el) => el.getClientRects().length);
  }

  function animateBlocks(blocks) {
    if (!blocks.length) return;
    blocks.forEach((el) => animated.add(el));
    enter(blocks);
    blocks.forEach((el) => {
      bars(el);
      countUp(el);
    });
  }

  function watchWorkspace() {
    const root = document.querySelector(".workspace-inner");
    if (!root) return;
    const observer = new MutationObserver((records) => {
      if (!inWindow() || !enabled()) return;
      const added = [];
      records.forEach((r) => r.addedNodes.forEach((n) => added.push(n)));
      animateBlocks(blocksIn(added));
    });
    observer.observe(root, { childList: true, subtree: true });
    window.addEventListener("hashchange", () => openWindow());
    // Static parts of the page that are already there on load.
    animateBlocks(blocksIn([...root.querySelectorAll("[data-route-view]:not([hidden]) > *, .profile-layout > *, .breadcrumbs")]));
  }

  // The dashboard step tracker: steps appear one by one once, on page load.
  function watchStepper() {
    const stepper = document.getElementById("stepper");
    if (!stepper) return;
    const run = () => {
      const steps = stepper.querySelectorAll("li");
      if (!steps.length) return false;
      play(steps, { opacity: { from: 0 }, translateX: { from: -10 }, duration: 420, delay: stagger(60), ease: "outCubic" });
      play(stepper.querySelector("li.current"), { scale: { from: 0.86 }, duration: 700, delay: 380, ease: "outBack(2.4)" });
      return true;
    };
    if (run()) return;
    const observer = new MutationObserver(() => {
      if (run()) observer.disconnect();
    });
    observer.observe(stepper, { childList: true });
    setTimeout(() => observer.disconnect(), 4000);
  }

  // ---------- windows, toasts ----------
  function watchOverlays() {
    const observer = new MutationObserver((records) => {
      if (!enabled()) return;
      records.forEach((r) =>
        r.addedNodes.forEach((node) => {
          if (!(node instanceof HTMLElement)) return;
          if (node.classList.contains("modal-backdrop")) {
            play(node, { opacity: { from: 0 }, duration: 220, ease: "outQuad" });
            const box = node.querySelector(".modal, .program-window");
            play(box, { opacity: { from: 0 }, scale: { from: 0.96 }, translateY: { from: 14 }, duration: 380, ease: "outCubic" });
            const cards = node.querySelectorAll(".program-card");
            if (cards.length) enter(cards, { y: 10, step: 35, delay: 160, duration: 380 });
            node.querySelectorAll(".timeline").forEach(drawTimeline);
          }
          if (node.classList.contains("toast")) {
            play(node, { opacity: { from: 0 }, translateX: { from: 28 }, duration: 360, ease: "outCubic" });
          }
          if (node.classList.contains("toast-region")) node.querySelectorAll(".toast").forEach((t) => play(t, { opacity: { from: 0 }, translateX: { from: 28 }, duration: 360, ease: "outCubic" }));
        })
      );
    });
    observer.observe(document.body, { childList: true });
    const region = document.querySelector(".toast-region");
    if (region) observer.observe(region, { childList: true });
    // Toast regions are created lazily: watch the one that appears.
    new MutationObserver((records) => {
      records.forEach((r) => r.addedNodes.forEach((n) => n instanceof HTMLElement && n.classList.contains("toast-region") && observer.observe(n, { childList: true })));
    }).observe(document.body, { childList: true });
  }

  // ---------- Motion: blocks below the fold appear when they are scrolled into view ----------
  const REVEAL = ".card, .faq-item, .doc-card, .faculty-card, .metric-card, .program-card, .result-row, .notice-list > li, .help-page section";
  const REVEAL_SKIP = SKIP + ", .modal-backdrop, .user-panel, .reveal-wait, .faq-list, #detailBox .stack"; // the FAQ answers scroll inside their own panel
  const watched = new WeakSet();

  function scrollReveal() {
    if (!motionOn() || !M.inView) return;
    const limit = window.innerHeight * 0.95;
    document.querySelectorAll(REVEAL).forEach((el) => {
      if (watched.has(el) || el.hidden) return;
      const box = el.getBoundingClientRect();
      if (!box.height) return; // not shown yet (another tab or route): checked again when it appears
      watched.add(el);
      if (el.parentElement && el.parentElement.closest(REVEAL_SKIP)) return; // inside a block that will appear anyway
      if (el.closest(SKIP + ", .modal-backdrop, .user-panel")) return;
      if (box.top < limit) return; // already on screen: the page entrance handles it
      el.classList.add("reveal-wait");
      M.inView(
        el,
        () => {
          el.classList.remove("reveal-wait");
          if (!motionOn()) return;
          const clean = () => {
            el.style.removeProperty("transform");
            el.style.removeProperty("opacity");
          };
          M.animate(el, { opacity: [0, 1], y: [22, 0] }, { duration: 0.55, ease: EASE_OUT }).then(clean);
          setTimeout(clean, 900); // also when the animation was cut short (fast scrolling) and never reported its end
        },
        { amount: 0.12 }
      );
    });
  }

  // Blocks the page jumped past (a link to an anchor, a restored scroll position) show at once, so
  // nothing above the screen stays invisible.
  function revealPassed() {
    document.querySelectorAll(".reveal-wait").forEach((el) => {
      if (el.getBoundingClientRect().bottom < 0) el.classList.remove("reveal-wait");
    });
  }
  let passedQueued = false;
  window.addEventListener(
    "scroll",
    () => {
      if (passedQueued) return;
      passedQueued = true;
      requestAnimationFrame(() => {
        passedQueued = false;
        revealPassed();
      });
    },
    { capture: true, passive: true }
  );

  // ---------- Motion: a thin line on top of the page shows how far it is scrolled ----------
  function scrollProgress() {
    if (!motionOn() || !M.scroll) return;
    const container = document.querySelector(".workspace-scroll");
    const bar = document.createElement("div");
    bar.className = "scroll-progress";
    bar.setAttribute("aria-hidden", "true");
    bar.hidden = true;
    document.body.appendChild(bar);
    M.scroll((progress) => (bar.style.transform = `scaleX(${progress})`), container ? { container } : {});
    const box = container || document.documentElement;
    refreshProgress = () => (bar.hidden = box.scrollHeight <= box.clientHeight + 120);
    window.addEventListener("resize", () => refreshProgress());
    refreshProgress();
  }
  let refreshProgress = () => {};

  // Content arrives after API calls: re-check new blocks and the page height once the page settles.
  function watchContent() {
    let timer = null;
    const run = () => {
      timer = null;
      scrollReveal();
      refreshProgress();
    };
    new MutationObserver(() => {
      if (!timer) timer = setTimeout(run, 120);
    }).observe(document.body, { childList: true, subtree: true });
    run();
  }

  // ---------- Motion: buttons sink a little when pressed and spring back ----------
  const PRESSABLE = ".btn, .hero-btn, .theme-toggle, .faculty-card, .metric-card";
  function pressSprings() {
    if (!M || !M.animate) return;
    let pressed = null;
    const release = () => {
      const el = pressed;
      pressed = null;
      if (!el) return;
      M.animate(el, { scale: 1 }, { type: "spring", stiffness: 520, damping: 14 }).then(() => {
        if (pressed === el) return;
        el.classList.remove("is-pressing");
        el.style.removeProperty("transform");
      });
    };
    document.addEventListener(
      "pointerdown",
      (event) => {
        if (!motionOn() || event.button !== 0) return;
        const el = event.target.closest(PRESSABLE);
        if (!el || el.disabled || el.getAttribute("aria-disabled") === "true") return;
        pressed = el;
        el.classList.add("is-pressing");
        M.animate(el, { scale: el.matches(".faculty-card, .metric-card") ? 0.985 : 0.95 }, { type: "spring", stiffness: 700, damping: 30 });
      },
      { passive: true }
    );
    ["pointerup", "pointercancel", "dragstart", "blur"].forEach((type) => window.addEventListener(type, release, { passive: true }));
  }

  // ---------- Anime.js: timelines, document check mark, bell, theme switch ----------
  // Review log in the document history window: the line draws down, then the entries follow.
  function drawTimeline(ol) {
    if (!ol || !enabled()) return;
    play(ol, { "--draw": { from: 0, to: 1 }, duration: 700, ease: "outQuart" });
    play(ol.children, { opacity: { from: 0 }, translateX: { from: -10 }, duration: 420, delay: stagger(90, 150), ease: "outCubic" });
  }

  // Deadline page: the track grows from the left, the date pins drop in one after another.
  let deadlinesDrawn = false;
  function drawDeadlines(box) {
    const line = box && box.querySelector(".dl-timeline");
    if (!line || deadlinesDrawn || !enabled()) return;
    deadlinesDrawn = true;
    play(line.querySelector(".track"), { scaleX: { from: 0 }, duration: 900, ease: "outExpo" });
    play(line.querySelectorAll(".month"), { opacity: { from: 0 }, duration: 400, delay: stagger(40, 300) });
    play(line.querySelectorAll(".pin"), { opacity: { from: 0 }, duration: 380, delay: stagger(70, 250), ease: "outQuad" });
    play(line.querySelectorAll(".pin .dot"), { scale: { from: 0 }, duration: 620, delay: stagger(70, 250), ease: "outBack(2.4)" });
    play(line.querySelector(".today"), { scaleY: { from: 0 }, opacity: { from: 0 }, duration: 600, delay: 700, ease: "outBack(1.6)" });
  }

  // A green circle and tick that draw themselves on a document card after a successful upload.
  const CHECK_SVG = '<svg class="doc-burst" viewBox="0 0 52 52" aria-hidden="true"><circle cx="26" cy="26" r="22"/><path d="M15 27.5l7.5 7.5L38 19"/></svg>';
  function checkMark(card) {
    if (!card || !enabled() || !lib.svg || !lib.svg.createDrawable) return;
    card.insertAdjacentHTML("beforeend", CHECK_SVG);
    const svg = card.lastElementChild;
    const [circle, tick] = lib.svg.createDrawable(svg.querySelectorAll("circle, path"));
    // One animation per property at a time: the fade-out starts only after the pop-in has finished.
    lib.animate(svg, {
      scale: { from: 0.6 },
      opacity: { from: 0 },
      duration: 380,
      ease: "outBack(2)",
      onComplete: () => setTimeout(() => lib.animate(svg, { opacity: 0, scale: 0.9, duration: 420, ease: "inQuad", onComplete: () => svg.remove() }), 1300),
    });
    lib.animate(circle, { draw: ["0 0", "0 1"], duration: 650, ease: "inOutQuad" });
    lib.animate(tick, { draw: ["0 0", "0 1"], duration: 420, delay: 480, ease: "outQuad" });
    play(card, { boxShadow: { from: "0 0 0 3px rgba(31, 143, 85, .45)", to: "0 0 0 0 rgba(31, 143, 85, 0)" }, duration: 1400, delay: 300, ease: "outQuad" });
  }

  // The notification bell rings when there is something new.
  function ring(link) {
    if (!link || !enabled()) return;
    play(link.querySelector(".nav-icon"), { rotate: [0, -18, 15, -10, 6, 0], duration: 900, ease: "inOutSine" });
    play(link.querySelector(".nav-count:not([hidden])"), { scale: { from: 0.3 }, duration: 600, ease: "outBack(2.6)" });
  }

  // Theme switch: colours cross-fade (CSS, class theme-anim) and the moon / sun icon turns.
  function themeSwitch(button) {
    if (reduce.matches) return;
    const root = document.documentElement;
    root.classList.add("theme-anim");
    clearTimeout(themeSwitch.timer);
    themeSwitch.timer = setTimeout(() => root.classList.remove("theme-anim"), 520);
    if (button) play(button.querySelectorAll("svg"), { rotate: { from: -100 }, scale: { from: 0.5 }, opacity: { from: 0 }, duration: 560, ease: "outBack(1.8)" });
  }

  // ---------- landing page and sign-in pages ----------
  function landing() {
    const hero = document.querySelector(".hero-content");
    if (!hero) return;
    play(".hero-bg", { scale: { from: 1.08 }, opacity: { from: 0.6 }, duration: 2200, ease: "outQuart" });
    play(".hero-logo", { opacity: { from: 0 }, scale: { from: 0.82 }, translateY: { from: 16 }, duration: 900, ease: "outBack(1.4)" });
    enter(hero.querySelectorAll(".hero-eyebrow, h1, .hero-actions"), { y: 22, step: 110, delay: 220, duration: 760 });
    enter(".hero-top > *, .hero-footer", { y: -8, step: 80, delay: 500, duration: 600 });
  }

  function authPages() {
    const wrap = document.querySelector(".auth-wrap");
    if (!wrap) return;
    enter(document.querySelectorAll(".auth-visual-text > *"), { y: 18, step: 120, delay: 120, duration: 760 });
    enter(wrap.querySelectorAll(":scope > section:not([hidden]) > :not([hidden]), :scope > .card:not([hidden]), :scope > form:not([hidden])"), { y: 16, delay: 60, duration: 520 });
    // Steps of a page (request, code, new password, done) appear the same way when they are shown.
    const observer = new MutationObserver((records) => {
      if (!enabled()) return;
      const shown = records.map((r) => r.target).filter((el) => el instanceof HTMLElement && !el.hidden && el.getClientRects().length && (el.matches(".card, form, section")));
      shown.forEach((el) => {
        enter(el, { y: 14, duration: 460 });
        pop(el.querySelectorAll(".sent-icon"), { delay: 120 });
      });
    });
    observer.observe(wrap, { attributes: true, attributeFilter: ["hidden"], subtree: true });
  }

  function start() {
    openWindow(2500);
    landing();
    authPages();
    watchWorkspace();
    watchStepper();
    watchOverlays();
    scrollProgress();
    watchContent();
    pressSprings();
  }

  // window.Motion is the Motion library itself, so this file's helpers live under window.SiteMotion.
  window.SiteMotion = { enabled, enter, pop, play, bars, countUp, checkMark, ring, themeSwitch, drawDeadlines, drawTimeline };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
