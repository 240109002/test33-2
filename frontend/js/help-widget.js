/* Help & FAQ, used on the dashboard Help page and the public help page.
   - Dashboard (options.assistant): one chat page. Empty state: "How can I help you?", suggestions and FAQ topic tiles;
     a topic opens its questions, and a question is answered at once from the FAQ. Typed questions go to the AI
     assistant (Ollama: answers from the applicant's own data and the published FAQ).
   - Public page: topics and an instant search on the left, the answers on the right. Searches that find nothing
     are reported (after the user stops typing) so the admissions office can add an answer.
   Both panels scroll inside themselves, so the page stays still on a computer screen. */
(function () {
  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" }[c]));
  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

  const SUGGESTIONS = ["What should I do next?", "Am I grant or paid?", "Which documents am I missing?", "How do I apply for a dormitory?"];
  const SEND_ICON = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 3 10 14"/><path d="M21 3 14 21l-4-7-7-4z"/></svg>';
  // "Was this helpful?" votes are remembered in this browser with their answer, so a rated FAQ answer says
  // what was chosen and offers "Change" instead of a bare thank-you. Older saves (ids only) still count as rated.
  const Votes = (() => {
    let map = {};
    try {
      map = JSON.parse(localStorage.getItem("faqVotes") || "{}") || {};
      for (const id of JSON.parse(localStorage.getItem("faqVoted") || "[]")) if (!map[id]) map[id] = "rated";
    } catch {
      map = {};
    }
    const save = () => {
      try {
        const keys = Object.keys(map).slice(-200);
        localStorage.setItem("faqVotes", JSON.stringify(Object.fromEntries(keys.map((k) => [k, map[k]]))));
        localStorage.removeItem("faqVoted");
      } catch {
        /* private mode: the vote is still counted */
      }
    };
    return {
      get: (id) => map[id] || null,
      // Sends the vote; when the answer was rated before, the server moves the count instead of adding a second one.
      cast(id, choice) {
        const before = map[id];
        if (before === choice) return;
        map[id] = choice;
        save();
        const body = { helpful: choice === "yes" };
        if (before === "yes" || before === "no") body.previous = before === "yes";
        api(`/faq/${id}/vote`, { method: "POST", body: JSON.stringify(body) }).catch(() => {});
      },
    };
  })();
  const votedHtml = (choice, fresh) => {
    const what = choice === "yes" ? "You found this helpful" : choice === "no" ? "You found this not helpful" : "You already rated this answer";
    return `<span class="muted small">${fresh ? "Thanks for your feedback. " : ""}${what}.</span><button class="link-btn small" type="button" data-vote-change>Change</button>`;
  };
  const askHtml = (cls) => `<span class="muted small">Was this helpful?</span><button class="${cls}" type="button" data-vote="yes">Yes</button><button class="${cls}" type="button" data-vote="no">No</button>`;
  const BOT_ICON = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v3"/><rect x="4" y="6" width="16" height="13" rx="4"/><path d="M9 12h.01M15 12h.01M9.5 15.5c1.5 1 3.5 1 5 0"/></svg>';

  function mountHelp(root, options = {}) {
    if (options.assistant) return mountChat(root, options);
    const withAssistant = false;
    root.innerHTML = `
      <section class="faq-browser ${withAssistant ? "with-assistant" : ""}" aria-label="Help and frequently asked questions">
        ${withAssistant ? `
        <section class="assistant-panel" aria-labelledby="assistantTitle">
          <header class="assistant-head">
            <span class="assistant-avatar">${BOT_ICON}</span>
            <div><h3 id="assistantTitle">AI Assistant</h3></div>
          </header>
          <div class="assistant-log" id="assistantLog" role="log" aria-live="polite" aria-label="Conversation" tabindex="0">
            <div class="assistant-welcome" data-welcome>
              <p><strong>Hi! Ask me anything about admission to SDU.</strong></p>
              <p class="muted small">Your score, Grant or Paid, documents, deadlines, the dormitory… in English, Russian or Kazakh.</p>
              <div class="assistant-suggestions" aria-label="Suggested questions">${SUGGESTIONS.map((q) => `<button class="chip" type="button" data-assistant-question>${esc(q)}</button>`).join("")}</div>
            </div>
          </div>
          <form class="assistant-form" id="assistantForm" autocomplete="off">
            <label class="sr-only" for="assistantQuestion">Your question</label>
            <input id="assistantQuestion" type="text" maxlength="500" placeholder="Type your question…" required>
            <button class="btn assistant-send" id="assistantSend" type="submit" aria-label="Send">${SEND_ICON}</button>
          </form>
        </section>` : `
        <aside class="faq-side">
          <div class="faq-search">
            <label class="sr-only" for="faqSearch">Search the FAQ</label>
            <svg class="faq-search-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
            <input id="faqSearch" type="search" placeholder="Search questions" autocomplete="off" enterkeyhint="search" aria-controls="faqList">
            <kbd class="faq-key" aria-hidden="true">/</kbd>
          </div>
          <p class="faq-side-label">Topics</p>
          <div class="faq-topics" data-faq-cats role="group" aria-label="Filter by topic"></div>
        </aside>`}
        <div class="faq-main">
          <div class="faq-main-head">
            <h3 data-faq-title>${withAssistant ? "Frequently asked questions" : "All questions"}</h3>
          </div>
          <div class="faq-list" id="faqList" data-faq-list tabindex="-1"><div class="loading-state">Loading…</div></div>
          <div class="faq-contact" data-faq-contact hidden></div>
        </div>
      </section>`;
    const list = root.querySelector("[data-faq-list]");
    const search = root.querySelector("#faqSearch");
    const cats = root.querySelector("[data-faq-cats]");
    const heading = root.querySelector("[data-faq-title]");
    const contactBox = root.querySelector("[data-faq-contact]");
    let entries = [];
    let category = "";
    let missTimer;
    let contact = "";
    const viewed = new Set();

    // Matched words are wrapped in <mark>; every piece of text is escaped first.
    const marked = (text, terms) => FaqSearch.highlight(text, terms).map((p) => (p.hit ? `<mark>${esc(p.text)}</mark>` : esc(p.text))).join("");
    const item = (f, terms, open) => `<details class="faq-item" data-faq="${f.id}"${open ? " open" : ""}>
        <summary><span>${marked(f.question, terms)}</span><svg class="faq-chevron" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></summary>
        <div class="faq-answer"><p>${marked(f.answer, terms)}</p>
          <div class="faq-helpful" data-helpful>${Votes.get(f.id) ? votedHtml(Votes.get(f.id)) : askHtml("btn secondary small")}</div>
        </div></details>`;

    function renderCats() {
      if (!cats) return;
      const counts = {};
      for (const f of entries) counts[f.category || "General"] = (counts[f.category || "General"] || 0) + 1;
      cats.innerHTML = [["", "All questions", entries.length], ...Object.entries(counts).map(([c, n]) => [c, c, n])]
        .map(([value, label, n]) => `<button type="button" class="faq-topic" data-cat="${esc(value)}" aria-pressed="${value === category}"><span>${esc(label)}</span><span class="faq-topic-count">${n}</span></button>`)
        .join("");
    }

    function render() {
      const q = search ? search.value.trim() : "";
      const pool = category ? entries.filter((f) => (f.category || "General") === category) : entries;
      clearTimeout(missTimer);
      list.scrollTop = 0;
      if (!q) {
        heading.textContent = withAssistant ? "Frequently asked questions" : category || "All questions";
        const groups = {};
        for (const f of pool) (groups[f.category || "General"] ||= []).push(f);
        list.innerHTML =
          Object.entries(groups).map(([cat, items]) => `${category ? "" : `<h4 class="faq-group">${esc(cat)}</h4>`}${items.map((f) => item(f, [], false)).join("")}`).join("");
        return;
      }
      const hits = FaqSearch.search(pool, q);
      heading.textContent = hits.length ? `${plural(hits.length, "answer")} for “${q}”` : "Search results";
      if (!hits.length) {
        list.innerHTML = `<div class="faq-empty">
            <p><strong>No answer found for “${esc(q)}”.</strong></p>
            <p class="muted small">Try another word${category ? ' or choose "All questions"' : ""}. Your search is passed to the admissions office so they can add an answer.</p>
            ${contact ? `<p class="small">Need help now? Contact the admissions office: <strong>${esc(contact)}</strong></p>` : ""}
            ${category ? '<button class="btn secondary small" type="button" data-all>Search all questions</button>' : ""}
          </div>`;
        // Remember what people could not find (after they stop typing), so the office can add an answer.
        if (q.length >= 3) missTimer = setTimeout(() => api("/faq/missed", { method: "POST", body: JSON.stringify({ query: q }) }).catch(() => {}), 1500);
        return;
      }
      list.innerHTML = hits.map((h, i) => item(h.entry, h.terms, i === 0)).join("");
    }

    async function loadFaq() {
      try {
        entries = await api("/faq");
        renderCats();
        render();
      } catch (error) {
        list.innerHTML = `<div class="banner error-banner">${esc(error.message)}</div>`;
      }
    }

    // The admissions office's own contact details, when the admin has entered them in Settings.
    async function loadContact() {
      try {
        const info = await api("/public/info");
        contact = [info.contact_email, info.contact_phone].filter(Boolean).join(" · ");
      } catch {
        contact = "";
      }
      if (!contact) return;
      const lines = contact.split(" · ").map((part) => `<span class="faq-contact-line">${esc(part)}</span>`).join("");
      contactBox.innerHTML = `<span><strong>Still have a question?</strong> Contact the admissions office:</span><span>${lines}</span>`;
      contactBox.hidden = false;
    }

    if (search) {
      search.addEventListener("input", render);
      search.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && search.value) {
          search.value = "";
          render();
        }
      });
    }
    // "/" jumps to the search box (or the assistant's question box), as on many sites.
    const quickInput = search || root.querySelector("#assistantQuestion");
    document.addEventListener("keydown", (e) => {
      if (e.key !== "/" || e.ctrlKey || e.metaKey || !root.isConnected || root.closest("[hidden]")) return;
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName) || document.activeElement.isContentEditable) return;
      e.preventDefault();
      quickInput.focus();
    });
    if (cats) cats.addEventListener("click", (e) => {
      const b = e.target.closest("[data-cat]");
      if (!b) return;
      category = b.dataset.cat;
      cats.querySelectorAll("[data-cat]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
      render();
    });
    // Opening an answer counts as a view (once per page visit).
    list.addEventListener("toggle", (e) => {
      const d = e.target;
      if (!d.open || !d.dataset.faq || viewed.has(d.dataset.faq)) return;
      viewed.add(d.dataset.faq);
      api(`/faq/${d.dataset.faq}/view`, { method: "POST" }).catch(() => {});
    }, true);
    list.addEventListener("click", (e) => {
      const jump = e.target.closest("[data-jump]");
      if (jump) {
        const d = list.querySelector(`.faq-item[data-faq="${jump.dataset.jump}"]`);
        if (!d) return;
        d.open = true;
        d.scrollIntoView({ block: "start", behavior: "smooth" });
        d.querySelector("summary").focus({ preventScroll: true });
        return;
      }
      if (e.target.closest("[data-all]")) {
        cats.querySelector('[data-cat=""]').click();
        return;
      }
      const change = e.target.closest("[data-vote-change]");
      if (change) {
        change.closest("[data-helpful]").innerHTML = askHtml("btn secondary small");
        return;
      }
      const vote = e.target.closest("[data-vote]");
      if (!vote) return;
      const id = Number(vote.closest("[data-faq]").dataset.faq);
      const box = vote.closest("[data-helpful]");
      Votes.cast(id, vote.dataset.vote);
      box.innerHTML = votedHtml(vote.dataset.vote, true) + (vote.dataset.vote === "no" && contact ? ` <span class="muted small">For a personal answer contact the admissions office: ${esc(contact)}</span>` : "");
    });
    loadFaq();
    loadContact();
    if (withAssistant) mountAssistant(root, options, openFaq);

    // Opens one FAQ answer in the list (used by the assistant's "See in FAQ" links).
    function openFaq(id) {
      const d = list.querySelector(`.faq-item[data-faq="${id}"]`);
      if (!d) return;
      list.querySelectorAll(".faq-item.flash").forEach((x) => x.classList.remove("flash"));
      d.open = true;
      d.classList.add("flash");
      d.scrollIntoView({ block: "start", behavior: "smooth" });
      setTimeout(() => d.classList.remove("flash"), 1800);
    }
  }

  // The AI assistant: a short conversation log, suggestions and one question box.
  function mountAssistant(root, options, openFaq) {
    const form = root.querySelector("#assistantForm");
    const input = root.querySelector("#assistantQuestion");
    const send = root.querySelector("#assistantSend");
    const log = root.querySelector("#assistantLog");
    const welcome = root.querySelector("[data-welcome]");
    const isRoute = options.isRoute || (() => false);
    const history = []; // the last few turns, so follow-up questions ("and for paid?") make sense

    function add(author, text, extra = {}) {
      if (welcome) welcome.hidden = true;
      const entry = document.createElement("article");
      entry.className = `assistant-message ${author === "you" ? "from-user" : "from-bot"}`;
      const body = document.createElement("p");
      body.textContent = text;
      entry.append(body);
      const actions = document.createElement("div");
      actions.className = "assistant-actions";
      if (extra.source) {
        const caption = document.createElement("small");
        caption.textContent = extra.source;
        actions.append(caption);
      }
      if (extra.link && /^#\/[a-z]+$/.test(extra.link.href) && isRoute(extra.link.href.slice(2))) {
        const a = document.createElement("a");
        a.href = extra.link.href;
        a.textContent = extra.link.label + " →";
        actions.append(a);
      }
      if (extra.faqId) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "link-btn";
        b.textContent = "See in FAQ";
        b.addEventListener("click", () => openFaq(extra.faqId));
        actions.append(b);
      }
      if (actions.childNodes.length) entry.append(actions);
      log.append(entry);
      log.scrollTop = log.scrollHeight;
      return entry;
    }

    function typing() {
      const el = document.createElement("div");
      el.className = "assistant-message from-bot typing";
      el.setAttribute("aria-label", "The assistant is typing");
      el.innerHTML = "<span></span><span></span><span></span>";
      log.append(el);
      log.scrollTop = log.scrollHeight;
      return el;
    }

    async function ask(question) {
      if (!question || send.disabled) return;
      send.disabled = true;
      input.value = "";
      add("you", question);
      const dots = typing();
      try {
        const res = await api("/assistant/ask", { method: "POST", body: JSON.stringify({ question, history: history.slice(-4) }) });
        dots.remove();
        add("bot", res.answer, { source: res.source_label, link: res.link, faqId: res.faq_id });
        history.push({ q: question, a: res.answer });
      } catch (error) {
        dots.remove();
        add("bot", error.message || "The assistant is unavailable right now. Please try again.");
        if (!input.value) input.value = question;
      } finally {
        send.disabled = false;
        input.focus();
      }
    }

    form.addEventListener("submit", (e) => {
      e.preventDefault();
      ask(input.value.trim());
    });
    root.querySelectorAll("[data-assistant-question]").forEach((b) => b.addEventListener("click", () => ask(b.textContent.trim())));
  }

  /* ---------- Dashboard: one chat page (assistant + FAQ topics inside it) ---------- */
  const TOPIC_ICON = {
    Documents: '<path d="M14 3H6v18h12V7z"/><path d="M14 3v4h4"/><path d="M9 13h6M9 17h6"/>',
    UNT: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
    Application: '<path d="M21 3 10 14"/><path d="M21 3 14 21l-4-7-7-4z"/>',
    Programs: '<path d="M4 21V8l8-5 8 5v13"/><path d="M9 21v-6h6v6"/>',
    Deadlines: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    Notifications: '<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 21h4"/>',
    Account: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    Dormitory: '<path d="M3 18V7M21 18v-5a3 3 0 0 0-3-3H10v8M3 14h18"/><circle cx="6.5" cy="11" r="1.5"/>',
    Help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .9-1 1.7M12 17h.01"/>',
  };
  // Which dashboard page an answer is about, so it can end with a button that opens it. The question is read
  // first (it says what the applicant wants), then the FAQ topic, then the answer.
  const PAGE_RULES = [
    [/\b(dorm|dormitory|housing|hostel)/i, "#/dorm", "Open Dormitory"],
    [/\b(faculty|faculties|program|programme|grant|paid|threshold|specialty)/i, "#/faculty", "Open Faculty & program"],
    [/\b(unt|ent|score|points|profile subject|subject)/i, "#/unt", "Open UNT results"],
    [/\b(document|upload|file|format|photo|certificate|scan)/i, "#/documents", "Open Documents"],
    [/\b(deadline|due date|dates?|when)\b/i, "#/deadlines", "Open Deadlines"],
    [/\b(notification|email updates?)/i, "#/notifications", "Open Notifications"],
    [/\b(submit|status|application)/i, "#/overview", "Open Overview"],
  ];
  const TOPIC_PAGE = { Dormitory: 0, Programs: 1, UNT: 2, Documents: 3, Deadlines: 4, Notifications: 5, Application: 6 };
  function pageFor(question, category, answer) {
    const hit = (text) => PAGE_RULES.find(([re]) => re.test(text || ""));
    const rule = hit(question) || (category in TOPIC_PAGE ? PAGE_RULES[TOPIC_PAGE[category]] : null) || hit(answer);
    return rule ? { href: rule[1], label: rule[2] } : null;
  }
  const TOPIC_ORDER = ["Application", "Documents", "UNT", "Programs", "Deadlines", "Notifications", "Dormitory", "Account", "Help"];
  const icon = (name) => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${TOPIC_ICON[name] || TOPIC_ICON.Help}</svg>`;

  function mountChat(root, options) {
    const isRoute = options.isRoute || (() => false);
    root.innerHTML = `
      <section class="help-chat" aria-label="AI Assistant and frequently asked questions">
        <header class="hc-head">
          <span class="assistant-avatar">${BOT_ICON}</span>
          <h3>AI Assistant</h3>
          <button class="btn ghost small hc-new" type="button" data-new hidden>New chat</button>
        </header>
        <div class="hc-body" id="assistantLog" role="log" aria-live="polite" tabindex="-1">
          <div class="hc-hero" data-hero>
            <h2>How can I help you?</h2>
            <div class="hc-suggest">${SUGGESTIONS.map((q) => `<button class="hc-chip" type="button" data-ask>${esc(q)}</button>`).join("")}</div>
            <div class="hc-panel" data-panel><div class="loading-state">Loading…</div></div>
          </div>
        </div>
        <div class="hc-foot">
          <div class="hc-pop" data-pop hidden></div>
          <form class="assistant-form" id="assistantForm" autocomplete="off">
            <button class="hc-topics-btn" type="button" data-topics-btn aria-label="Browse FAQ topics" title="Browse FAQ topics" hidden>${icon("Help")}</button>
            <label class="sr-only" for="assistantQuestion">Your question</label>
            <input id="assistantQuestion" type="text" maxlength="500" placeholder="Ask a question…" required>
            <button class="btn assistant-send" id="assistantSend" type="submit" aria-label="Send">${SEND_ICON}</button>
          </form>
        </div>
      </section>`;
    const log = root.querySelector("[data-hero]").parentElement;
    const hero = root.querySelector("[data-hero]");
    const panel = root.querySelector("[data-panel]");
    const pop = root.querySelector("[data-pop]");
    const form = root.querySelector("#assistantForm");
    const input = root.querySelector("#assistantQuestion");
    const send = root.querySelector("#assistantSend");
    const newBtn = root.querySelector("[data-new]");
    const topicsBtn = root.querySelector("[data-topics-btn]");
    let entries = [];
    let history = [];
    const viewed = new Set();

    const groups = () => {
      const g = {};
      for (const f of entries) (g[f.category || "Help"] ||= []).push(f);
      delete g.Help; // questions about the assistant itself: it answers them, no tile needed (8 tiles = 2 even rows)
      return Object.entries(g).sort((a, b) => (TOPIC_ORDER.indexOf(a[0]) + 1 || 99) - (TOPIC_ORDER.indexOf(b[0]) + 1 || 99));
    };
    // Topic tiles, or the questions of one topic, in the hero panel or the pop-up above the question box.
    function renderPanel(box, cat) {
      if (!cat) {
        box.innerHTML = `<div class="hc-topics">${groups()
          .map(([c]) => `<button class="hc-topic" type="button" data-topic="${esc(c)}"><span class="hc-topic-icon">${icon(c)}</span><span>${esc(c)}</span></button>`)
          .join("")}</div>`;
      } else {
        const items = entries.filter((f) => (f.category || "Help") === cat);
        box.innerHTML = `<div class="hc-topic-head"><button class="link-btn" type="button" data-back>← All topics</button><span class="hc-topic-title">${icon(cat)} ${esc(cat)}</span></div>
          <div class="hc-qlist">${items.map((f) => `<button class="hc-q" type="button" data-faq="${f.id}">${esc(f.question)}</button>`).join("")}</div>`;
      }
      if (box === panel) hero.querySelector(".hc-suggest").hidden = Boolean(cat);
    }
    function startChat() {
      pop.hidden = true;
      if (!hero.hidden) {
        hero.hidden = true;
        newBtn.hidden = false;
        topicsBtn.hidden = false;
        root.querySelector(".help-chat").classList.add("chatting");
      }
    }
    function resetChat() {
      log.querySelectorAll(".assistant-message").forEach((m) => m.remove());
      history = [];
      hero.hidden = false;
      pop.hidden = true;
      renderPanel(panel);
      newBtn.hidden = true;
      topicsBtn.hidden = true;
      root.querySelector(".help-chat").classList.remove("chatting");
      input.focus();
    }

    function add(author, text, extra = {}) {
      startChat();
      const entry = document.createElement("article");
      entry.className = `assistant-message ${author === "you" ? "from-user" : "from-bot"}`;
      const body = document.createElement("p");
      body.textContent = text;
      entry.append(body);
      const actions = document.createElement("div");
      actions.className = "assistant-actions";
      if (extra.link && /^#\/[a-z]+$/.test(extra.link.href) && isRoute(extra.link.href.slice(2))) {
        const a = document.createElement("a");
        a.href = extra.link.href;
        a.className = "btn small hc-go";
        a.textContent = extra.link.label + " →";
        entry.append(a);
      }
      if (extra.related && extra.related.length) {
        for (const f of extra.related) {
          const b = document.createElement("button");
          b.type = "button";
          b.className = "hc-chip small";
          b.dataset.faq = f.id;
          b.textContent = f.question;
          actions.append(b);
        }
      }
      if (actions.childNodes.length) entry.append(actions);
      // An answer taken from the FAQ asks "Was this helpful?"; the vote feeds the Helpful column on Admin → FAQ.
      if (author === "bot" && extra.faqId) {
        const fb = document.createElement("div");
        fb.className = "hc-helpful";
        fb.dataset.helpfulFor = extra.faqId;
        fb.innerHTML = Votes.get(extra.faqId) ? votedHtml(Votes.get(extra.faqId)) : askHtml("hc-vote");
        entry.append(fb);
      }
      log.append(entry);
      log.scrollTop = log.scrollHeight;
      return entry;
    }
    function typing() {
      const el = document.createElement("div");
      el.className = "assistant-message from-bot typing";
      el.innerHTML = "<span></span><span></span><span></span>";
      log.append(el);
      log.scrollTop = log.scrollHeight;
      return el;
    }
    // Related questions under an answer (other FAQ entries of the same topic), at most 3.
    const relatedTo = (f) => entries.filter((x) => x.category === f.category && x.id !== f.id).slice(0, 3);

    // A FAQ question picked from a topic: answered at once from the FAQ, no model needed.
    function showFaq(id) {
      const f = entries.find((x) => String(x.id) === String(id));
      if (!f) return;
      add("you", f.question);
      add("bot", f.answer, { related: relatedTo(f), faqId: f.id, link: pageFor(f.question, f.category, f.answer) });
      history.push({ q: f.question, a: f.answer });
      if (!viewed.has(f.id)) {
        viewed.add(f.id);
        api(`/faq/${f.id}/view`, { method: "POST" }).catch(() => {});
      }
    }

    async function ask(question) {
      if (!question || send.disabled) return;
      send.disabled = true;
      input.value = "";
      add("you", question);
      const dots = typing();
      try {
        const res = await api("/assistant/ask", { method: "POST", body: JSON.stringify({ question, history: history.slice(-4) }) });
        dots.remove();
        const related = (res.related || [res.faq_id]).filter(Boolean).filter((id) => id !== res.faq_id || res.mode === "model")
          .map((id) => entries.find((f) => f.id === id)).filter(Boolean).slice(0, 3);
        const faq = res.source === "faq" ? entries.find((f) => f.id === res.faq_id) : null;
        add("bot", res.answer, { link: res.link || pageFor(question, faq && faq.category, res.answer), related: res.source === "faq" ? related.filter((f) => f.answer !== res.answer) : [], faqId: res.source === "faq" ? res.faq_id : null });
        history.push({ q: question, a: res.answer });
      } catch (error) {
        dots.remove();
        add("bot", error.message || "The assistant is unavailable right now. Please try again.");
        if (!input.value) input.value = question;
      } finally {
        send.disabled = false;
        input.focus();
      }
    }

    form.addEventListener("submit", (e) => {
      e.preventDefault();
      ask(input.value.trim());
    });
    root.addEventListener("click", (e) => {
      const t = e.target.closest("button");
      if (!t || !root.contains(t)) return;
      if (t.dataset.vote && t.closest("[data-helpful-for]")) {
        const fb = t.closest("[data-helpful-for]");
        const id = Number(fb.dataset.helpfulFor);
        Votes.cast(id, t.dataset.vote);
        root.querySelectorAll(`[data-helpful-for="${id}"]`).forEach((x) => (x.innerHTML = votedHtml(t.dataset.vote, x === fb)));
        return;
      }
      if (t.matches("[data-vote-change]") && t.closest("[data-helpful-for]")) {
        t.closest("[data-helpful-for]").innerHTML = askHtml("hc-vote");
        return;
      }
      if (t.matches("[data-ask]")) ask(t.textContent.trim());
      else if (t.dataset.topic) renderPanel(t.closest("[data-pop]") ? pop : panel, t.dataset.topic);
      else if (t.matches("[data-back]")) renderPanel(t.closest("[data-pop]") ? pop : panel);
      else if (t.dataset.faq) showFaq(t.dataset.faq);
      else if (t.matches("[data-new]")) resetChat();
      else if (t.matches("[data-topics-btn]")) {
        pop.hidden = !pop.hidden;
        if (!pop.hidden) renderPanel(pop);
      }
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !pop.hidden) { pop.hidden = true; return; }
      if (e.key !== "/" || e.ctrlKey || e.metaKey || !root.isConnected || root.closest("[hidden]")) return;
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) return;
      e.preventDefault();
      input.focus();
    });

    api("/faq")
      .then((rows) => {
        entries = rows;
        renderPanel(panel);
      })
      .catch((error) => (panel.innerHTML = `<div class="banner error-banner">${esc(error.message)}</div>`));
  }

  window.HelpWidget = { mount: mountHelp };
})();
