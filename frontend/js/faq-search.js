/* FAQ search shared by the browser (instant results while typing) and the server (the assistant and
   GET /api/faq). It ranks published FAQ entries by the words of the query: whole words, word beginnings
   ("doc" finds "documents") and small typos ("dedline" finds "deadline"). Common Russian and Kazakh
   words are mapped to the English words used in the FAQ, so "общежитие" or "ҰБТ" also find answers. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.FaqSearch = factory();
})(typeof self !== "undefined" ? self : this, function () {
  const STOP = new Set(
    "the and for what how can you are is do does my with where when which that this have a to of in on it be i me at by or if an as from will was not get about any there your into than then"
      .split(" ")
      .concat("как что где когда мне мой моя мои это или для при так чтобы ли не на в во с со и по из у о об от до же бы".split(" "))
      .concat("қалай қайда қашан мен менің бұл үшін және не ма ме ба бе па пе".split(" "))
  );

  // Russian / Kazakh word beginnings ("=" means the whole word) -> English search words used in the FAQ.
  const SYNONYMS = [
    [["документ", "құжат", "файл"], ["document", "file"]],
    [["загруз", "загрузить", "жүкте", "upload"], ["upload"]],
    [["формат", "pdf", "jpg", "png"], ["format", "pdf", "jpg", "png"]],
    [["справк", "медицин", "анықтама"], ["medical", "certificate"]],
    [["удостоверен", "паспорт", "куәлік", "жеке"], ["identity", "id"]],
    [["аттестат", "диплом"], ["school", "certificate"]],
    [["фото", "сурет", "фотограф"], ["photo"]],
    [["ент", "ұбт", "балл", "ұпай", "тест"], ["unt", "score"]],
    [["грант", "стипенди"], ["grant"]],
    [["платн", "оплат", "ақылы"], ["paid"]],
    [["программ", "специальн", "мамандық", "факультет"], ["program", "faculty"]],
    [["заявк", "заявлен", "өтініш", "подать", "подач", "тапсыр"], ["application", "submit"]],
    [["срок", "дедлайн", "мерзім", "до какого", "крайн"], ["deadline"]],
    [["уведомлен", "хабарлам", "оповещ", "напомин", "еске сал"], ["notification", "reminder"]],
    [["почт", "письм", "email", "e-mail", "мейл", "хат"], ["email"]],
    [["пароль", "құпия"], ["password"]],
    [["вход", "войти", "логин", "кіру", "сессия"], ["sign", "login", "session"]],
    [["общежит", "жатақхана", "общага"], ["dormitory"]],
    [["исправ", "отклон", "түзет", "қабылданбады"], ["correction", "rejected"]],
    [["провер", "тексер", "нейросет", "искусствен", "=ии", "=ai", "=жи"], ["check", "automatic"]],
    [["забыл", "восстанов", "сброс", "ұмыт"], ["forgot", "reset"]],
    [["смен", "измен", "поменя", "өзгерт"], ["change"]],
    [["принима", "приняли", "принят", "қабылда"], ["accepted"]],
    [["устройств", "телефон", "компьютер", "құрылғы"], ["devices", "signed"]],
    [["календар", "күнтізбе"], ["calendar"]],
    [["оригинал", "принести", "адрес", "приёмн", "приемн", "қабылдау"], ["original", "admissions", "office"]],
    [["профил", "имя", "фамил", "есім", "тегі"], ["profile", "name"]],
    [["статус", "күй", "этап"], ["status"]],
    [["ассистент", "помощник", "көмекші", "чат"], ["assistant"]],
  ];

  const norm = (text) => String(text || "").toLowerCase().replace(/ё/g, "е");
  function tokens(text) {
    return norm(text)
      .split(/[^\p{L}\p{N}]+/u)
      .filter((w) => w && (w.length > 1 || /\d/.test(w)) && !STOP.has(w));
  }

  // Edit distance, stopping early once it is larger than max.
  function distance(a, b, max) {
    if (Math.abs(a.length - b.length) > max) return max + 1;
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i];
      let best = i;
      for (let j = 1; j <= b.length; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cur[j] = Math.min(cur[j], prev[j - 2] + 1);
        best = Math.min(best, cur[j]);
      }
      if (best > max) return max + 1;
      prev = cur;
    }
    return prev[b.length];
  }

  // Rough English word stem, so "receiving" finds "receive" and "uploaded" finds "upload".
  const stem = (w) => (w.length > 4 && /^[a-z]+$/.test(w) ? w.replace(/(ing|ed|es|s)$/, "").replace(/e$/, "") : w);

  // How well one query word matches one FAQ word: 1 exact, 0.9 same stem, 0.85 beginning, 0.65 small typo, 0.
  function wordMatch(q, w) {
    if (q === w) return 1;
    if (q.length > 4 && stem(q) === stem(w)) return 0.9;
    if (q.length >= 3 && w.startsWith(q)) return 0.85;
    if (w.length >= 4 && q.startsWith(w)) return 0.75; // "documents" vs "document"
    if (q.length >= 4) {
      const max = q.length >= 7 ? 2 : 1;
      if (distance(q, w, max) <= max) return 0.65;
      if (w.length > q.length && distance(q, w.slice(0, q.length), 1) <= 1) return 0.55; // typo in a beginning
    }
    return 0;
  }

  // The query's words, each with the English words its Russian / Kazakh meaning adds.
  function expand(query) {
    const text = norm(query);
    const words = tokens(text);
    return words.map((word) => {
      const alts = new Set([word]);
      const hit = (k) => (k[0] === "=" ? word === k.slice(1) : k.includes(" ") ? text.includes(k) : word.startsWith(k));
      for (const [keys, english] of SYNONYMS) if (keys.some(hit)) english.forEach((e) => alts.add(e));
      return [...alts];
    });
  }

  function prepare(entry) {
    return {
      entry,
      question: tokens(entry.question),
      answer: tokens(entry.answer),
      category: tokens(entry.category),
      phrase: norm(entry.question),
    };
  }

  // entries: [{ id, question, answer, category }]. Returns [{ entry, score, terms }] best first, where
  // terms are the FAQ words that matched (for highlighting).
  function search(entries, query, { limit = 50 } = {}) {
    const groups = expand(query);
    if (!groups.length) return [];
    const q = norm(query).trim();
    const items = (entries || []).map(prepare);
    // Words found in no entry at all ("please", a word in another language) do not count against a match.
    const known = groups.filter((alts) => items.some((item) => ["question", "category", "answer"].some((f) => item[f].some((w) => alts.some((a) => wordMatch(a, w) > 0)))));
    const needed = Math.max(1, Math.ceil(known.length * 0.6));
    const out = [];
    for (const item of items) {
      let score = 0;
      let found = 0;
      const terms = new Set();
      for (const alts of groups) {
        let best = 0;
        for (const [field, weight] of [["question", 3], ["category", 2], ["answer", 1]]) {
          for (const w of item[field]) {
            for (const a of alts) {
              const m = wordMatch(a, w) * weight;
              if (m > 0) {
                if (m > best) best = m;
                terms.add(w);
              }
            }
          }
        }
        if (best > 0) found++;
        score += best;
      }
      // Most of the query's words must be found somewhere.
      if (!found || found < needed) continue;
      if (q.length > 3 && item.phrase.includes(q)) score += 4;
      out.push({ entry: item.entry, score: Math.round((score / Math.max(1, known.length)) * 100) / 100, terms: [...terms] });
    }
    // Equal scores: the admin's order first (the core questions come before the detailed ones added later),
    // then the shorter (more focused) question.
    out.sort((a, b) => b.score - a.score || (a.entry.sort_order || 0) - (b.entry.sort_order || 0) || a.entry.question.length - b.entry.question.length);
    // Leave out weak side matches when there are clearly better ones.
    const top = out.length ? out[0].score : 0;
    return out.filter((hit) => hit.score >= top * 0.35).slice(0, limit);
  }

  // Splits text into [{ text, hit }] parts so a page can wrap the matched words without using innerHTML on user text.
  function highlight(text, terms) {
    const source = String(text || "");
    if (!terms || !terms.length) return [{ text: source, hit: false }];
    const parts = [];
    const re = /[\p{L}\p{N}]+/gu;
    let last = 0;
    let m;
    const set = new Set(terms);
    while ((m = re.exec(source))) {
      if (set.has(norm(m[0]))) {
        if (m.index > last) parts.push({ text: source.slice(last, m.index), hit: false });
        parts.push({ text: m[0], hit: true });
        last = m.index + m[0].length;
      }
    }
    if (last < source.length) parts.push({ text: source.slice(last), hit: false });
    return parts;
  }

  return { search, highlight, tokens, distance, wordMatch, expand };
});
