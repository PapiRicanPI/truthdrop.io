/* Truthdrop Evidence Search: static, no server, no tracking, no AI. */
(() => {
  "use strict";

  const PAGE_SIZE = 20;
  const RECENT_KEY = "truthdrop.recent";
  const STOP = new Set(("a an and are as at be but by for from has have in is it its of on or " +
    "that the their this to was were will with ng sa ang mga").split(" "));

  const $ = (id) => document.getElementById(id);
  const els = {
    form: $("search-form"), q: $("q"), clear: $("clear"), docFilter: $("doc-filter"), sort: $("sort"),
    status: $("status"), results: $("results"), more: $("more"), heading: $("results-heading"),
    entitiesWrap: $("entities-wrap"), entities: $("entities"),
    recentWrap: $("recent-wrap"), recent: $("recent"), forgetRecent: $("forget-recent"),
    library: $("library"), built: $("built"), copyStatus: $("copy-status"),
  };

  let data = null;          // index.json
  let docsById = new Map();
  let folded = [];          // per page: folded text, same length as original
  let postings = new Map(); // term -> Map(pageIndex -> tf)
  let pageLen = [];
  let avgLen = 1;
  let lastHits = [];
  let shown = 0;
  let lastQuery = null;

  /* ---------- text helpers ---------- */
  // Lowercase and strip accents one character at a time so positions line up with the original.
  function fold(s) {
    let out = "";
    for (const ch of s) {
      let f = ch.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
      if (f.length !== ch.length) f = f.length > ch.length ? f.slice(0, ch.length) : ch.toLowerCase().padEnd(ch.length, " ").slice(0, ch.length);
      out += f;
    }
    return out;
  }
  const tokenize = (s) => s.match(/[\p{L}\p{N}]+/gu) || [];
  const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  function safeUrl(u) {
    try {
      const url = new URL(u);
      return url.protocol === "https:" || url.protocol === "http:" ? url.href : "";
    } catch { return ""; }
  }

  /* ---------- indexing ---------- */
  function buildIndex() {
    docsById = new Map(data.documents.map((d) => [d.id, d]));
    folded = data.pages.map((p) => fold(p.text));
    let total = 0;
    folded.forEach((text, i) => {
      const toks = tokenize(text);
      pageLen[i] = toks.length;
      total += toks.length;
      for (const t of toks) {
        let m = postings.get(t);
        if (!m) postings.set(t, (m = new Map()));
        m.set(i, (m.get(i) || 0) + 1);
      }
    });
    avgLen = total / Math.max(1, folded.length);
  }

  function parseQuery(raw) {
    const phrases = [];
    const rest = raw.replace(/"([^"]+)"/g, (_, p) => { if (p.trim()) phrases.push(fold(p.trim())); return " "; });
    const terms = [...new Set(tokenize(fold(rest)).filter((t) => !STOP.has(t)))];
    // A phrase's words also count as terms, so we can rank and narrow quickly.
    const phraseTerms = phrases.flatMap((p) => tokenize(p));
    return { phrases, terms, phraseTerms };
  }

  // For the word still being typed, also match words that start with it.
  function expand(term, isLast) {
    if (postings.has(term) && !isLast) return [term];
    const list = postings.has(term) ? [term] : [];
    if (isLast && term.length >= 3) {
      for (const k of postings.keys()) if (k !== term && k.startsWith(term)) list.push(k);
    }
    return list;
  }

  function search(raw, docId) {
    const q = parseQuery(raw);
    if (!q.terms.length && !q.phrases.length) return { hits: [], q, loose: false };
    const N = folded.length;
    const groups = q.terms.map((t, i) => expand(t, i === q.terms.length - 1 && !/\s$/.test(raw)));
    const phraseRes = q.phrases.map((p) => new RegExp(p.split(/\s+/).map(escapeRe).join("\\s+"), "g"));

    const candidates = (requireAll) => {
      let set = null;
      const all = [...groups, ...q.phraseTerms.map((t) => [t])];
      for (const g of all) {
        const s = new Set();
        for (const t of g) for (const i of (postings.get(t) || new Map()).keys()) s.add(i);
        if (requireAll) set = set ? new Set([...set].filter((x) => s.has(x))) : s;
        else { set = set || new Set(); s.forEach((x) => set.add(x)); }
      }
      return set || new Set();
    };

    const score = (pages) => {
      const out = [];
      for (const i of pages) {
        const page = data.pages[i];
        if (docId && page.doc !== docId) continue;
        if (!phraseRes.every((re) => { re.lastIndex = 0; return re.test(folded[i]); })) continue;
        let s = 0;
        for (const g of groups) {
          for (const t of g) {
            const m = postings.get(t);
            const tf = m && m.get(i);
            if (!tf) continue;
            const idf = Math.log(1 + (N - m.size + 0.5) / (m.size + 0.5));
            const k = 1.2, b = 0.75;
            s += idf * (tf * (k + 1)) / (tf + k * (1 - b + b * pageLen[i] / avgLen)) * (t === q.terms[groups.indexOf(g)] ? 1 : 0.6);
          }
        }
        s += phraseRes.length * 3;
        out.push({ i, score: s });
      }
      return out;
    };

    let hits = score(candidates(true));
    let loose = false;
    if (!hits.length && groups.length > 1 && !q.phrases.length) {
      hits = score(candidates(false));
      loose = hits.length > 0;
    }
    return { hits, q, loose, phraseRes };
  }

  function sortHits(hits, mode) {
    const date = (h) => (docsById.get(data.pages[h.i].doc).date || "");
    if (mode === "newest") hits.sort((a, b) => date(b).localeCompare(date(a)) || b.score - a.score);
    else if (mode === "oldest") hits.sort((a, b) => date(a).localeCompare(date(b)) || b.score - a.score);
    else hits.sort((a, b) => b.score - a.score);
    return hits;
  }

  /* ---------- highlighting and snippets ---------- */
  function matchRanges(i, q, phraseRes) {
    const text = folded[i];
    const ranges = [];
    for (const re of phraseRes) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(text))) ranges.push([m.index, m.index + m[0].length]);
    }
    const words = q.terms;
    if (words.length) {
      const re = new RegExp("(?<![\\p{L}\\p{N}])(?:" + words.map(escapeRe).join("|") + ")[\\p{L}\\p{N}]*", "gu");
      let m;
      while ((m = re.exec(text))) ranges.push([m.index, m.index + m[0].length]);
    }
    ranges.sort((a, b) => a[0] - b[0]);
    const merged = [];
    for (const r of ranges) {
      const last = merged[merged.length - 1];
      if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
      else merged.push(r.slice());
    }
    return merged;
  }

  function window_(text, ranges, radius) {
    const center = ranges.length ? ranges[0][0] : 0;
    let start = Math.max(0, center - radius);
    let end = Math.min(text.length, center + radius * 2);
    if (start > 0) { const sp = text.indexOf(" ", start); if (sp > -1 && sp < center) start = sp + 1; }
    if (end < text.length) { const sp = text.lastIndexOf(" ", end); if (sp > center) end = sp; }
    return [start, end];
  }

  function appendHighlighted(parent, text, ranges, start, end) {
    let pos = start;
    for (const [a, b] of ranges) {
      if (b <= start || a >= end) continue;
      const s = Math.max(a, start), e = Math.min(b, end);
      if (s > pos) parent.append(text.slice(pos, s));
      const mark = document.createElement("mark");
      mark.textContent = text.slice(s, e);
      parent.append(mark);
      pos = e;
    }
    if (pos < end) parent.append(text.slice(pos, end));
  }

  // The sentence holding the first match, cut at sentence ends, blank lines and list items.
  function quoteFor(text, ranges) {
    const at = ranges.length ? ranges[0][0] : 0;
    const boundary = /[.!?]["”)]?(?=\s)|\n\s*\n|\n(?=\s*(?:\d+[.)]|[-•*])\s)|\n(?=[A-Z][\w ]{0,30}:\s)/g;
    let s = 0, e = text.length, m;
    while ((m = boundary.exec(text))) {
      const end = m.index + m[0].length;
      if (end <= at) s = end;
      else { e = /^[.!?]/.test(m[0]) ? end : m.index; break; }
    }
    if (at - s > 200) s = text.lastIndexOf(" ", at - 120) + 1;
    if (e - s > 320) e = Math.max(at + 20, text.lastIndexOf(" ", s + 300));
    let quote = text.slice(s, e).replace(/\s+/g, " ").trim();
    if (s > 0 && !/^[A-Z0-9"“(]/.test(quote)) quote = "…" + quote;
    if (e < text.length && !/[.!?"”)]$/.test(quote)) quote += "…";
    return quote;
  }

  function citationFor(doc, page, quote) {
    const parts = [`“${quote}”`, `${doc.title}.`];
    const pub = [doc.publisher, doc.date].filter(Boolean).join(", ");
    if (pub) parts.push(pub + ".");
    parts.push(`Page ${page.page} of ${doc.pages}.`);
    const url = sourceLink(doc, page.page);
    if (url) parts.push(url);
    parts.push(`File SHA-256: ${doc.sha256}.`);
    return parts.join(" ");
  }

  function sourceLink(doc, page) {
    const u = safeUrl(doc.url);
    if (!u) return "";
    return /\.pdf($|[?#])/i.test(u) && !u.includes("#") ? `${u}#page=${page}` : u;
  }

  /* ---------- rendering ---------- */
  function button(label, cls, onClick) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = cls;
    b.textContent = label;
    b.addEventListener("click", onClick);
    return b;
  }

  async function copyText(text, btn) {
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch {
      const ta = document.createElement("textarea");
      ta.value = text; ta.setAttribute("readonly", ""); ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.append(ta); ta.select();
      try { ok = document.execCommand("copy"); } catch { ok = false; }
      ta.remove(); btn.focus();
    }
    els.copyStatus.textContent = ok ? "Citation copied." : "Could not copy. Select the citation text and copy it.";
    const note = btn.parentElement.querySelector(".copied");
    if (note) note.textContent = ok ? "Copied" : "Copy failed: select the text above";
  }

  function renderHit(hit, q, phraseRes, n) {
    const page = data.pages[hit.i];
    const doc = docsById.get(page.doc);
    const text = page.text;
    const ranges = matchRanges(hit.i, q, phraseRes);
    const li = document.createElement("li");
    li.className = "result";
    li.tabIndex = -1;

    const h = document.createElement("h3");
    h.textContent = `${n}. ${doc.title}, page ${page.page}`;
    const meta = document.createElement("p");
    meta.className = "meta";
    meta.textContent = [doc.publisher, doc.date, `page ${page.page} of ${doc.pages}`, `${ranges.length} match${ranges.length === 1 ? "" : "es"} on this page`].filter(Boolean).join(" · ");

    const snip = document.createElement("p");
    snip.className = "snippet";
    const [s, e] = window_(text, ranges, 160);
    if (s > 0) snip.append("…");
    appendHighlighted(snip, text, ranges, s, e);
    if (e < text.length) snip.append("…");

    const citeLabel = document.createElement("p");
    citeLabel.className = "visually-hidden";
    citeLabel.textContent = "Citation:";
    const cite = document.createElement("p");
    cite.className = "citation";
    const citation = citationFor(doc, page, quoteFor(text, ranges));
    cite.textContent = citation;

    const full = document.createElement("div");
    full.className = "fulltext";
    full.id = `full-${hit.i}`;
    full.hidden = true;
    full.tabIndex = 0;
    full.setAttribute("aria-label", `Full text of ${doc.title}, page ${page.page}`);

    const actions = document.createElement("div");
    actions.className = "actions";
    actions.append(button("Copy citation", "btn primary small", (ev) => copyText(citation, ev.currentTarget)));
    const toggle = button("Show full page text", "btn small", () => {
      const open = full.hidden;
      if (open && !full.childNodes.length) appendHighlighted(full, text, ranges, 0, text.length);
      full.hidden = !open;
      toggle.setAttribute("aria-expanded", String(open));
      toggle.textContent = open ? "Hide full page text" : "Show full page text";
    });
    toggle.setAttribute("aria-expanded", "false");
    toggle.setAttribute("aria-controls", full.id);
    actions.append(toggle);
    const link = sourceLink(doc, page.page);
    if (link) {
      const a = document.createElement("a");
      a.className = "btn small";
      a.href = link;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.textContent = "Open original source (new tab)";
      actions.append(a);
    }
    const copied = document.createElement("span");
    copied.className = "copied";
    copied.setAttribute("aria-hidden", "true");
    actions.append(copied);

    li.append(h, meta, snip, citeLabel, cite, actions, full);
    return li;
  }

  function showMore(focusFirst) {
    const { q, phraseRes } = lastQuery;
    const frag = document.createDocumentFragment();
    const start = shown;
    const end = Math.min(lastHits.length, shown + PAGE_SIZE);
    let first = null;
    for (let k = start; k < end; k++) {
      const li = renderHit(lastHits[k], q, phraseRes, k + 1);
      if (!first) first = li;
      frag.append(li);
    }
    els.results.append(frag);
    shown = end;
    els.more.hidden = shown >= lastHits.length;
    els.more.textContent = `Show more results (${lastHits.length - shown} left)`;
    if (focusFirst && first) first.focus();
  }

  function run(record) {
    if (!data) return;
    const raw = els.q.value;
    const docId = els.docFilter.value;
    syncUrl(raw, docId);
    els.results.textContent = "";
    shown = 0;
    if (!raw.trim()) {
      lastHits = [];
      els.more.hidden = true;
      els.status.textContent = `Type a word, name or phrase to search ${data.documents.length} documents (${data.pages.length} pages).`;
      return;
    }
    const res = search(raw, docId);
    lastHits = sortHits(res.hits, els.sort.value);
    lastQuery = res;
    const pages = lastHits.length;
    const docCount = new Set(lastHits.map((h) => data.pages[h.i].doc)).size;
    const shownQ = raw.includes('"') ? raw.trim() : `“${raw.trim()}”`;
    if (!pages) {
      els.status.textContent = `No pages match ${shownQ}. Try fewer words, check spelling, or remove quotes.`;
      els.more.hidden = true;
      return;
    }
    els.status.textContent = `${pages} page${pages === 1 ? "" : "s"} in ${docCount} document${docCount === 1 ? "" : "s"} match ${shownQ}.` +
      (res.loose ? " No page has every word, so pages with any of the words are shown." : "");
    showMore(false);
    if (record) remember(raw.trim());
  }

  /* ---------- recent searches (kept only on this device) ---------- */
  function getRecent() {
    try { return JSON.parse(localStorage.getItem(RECENT_KEY) || "[]"); } catch { return []; }
  }
  function remember(term) {
    try {
      const list = [term, ...getRecent().filter((t) => t !== term)].slice(0, 8);
      localStorage.setItem(RECENT_KEY, JSON.stringify(list));
    } catch { /* storage blocked: fine */ }
    renderRecent();
  }
  function renderRecent() {
    const list = getRecent();
    els.recent.textContent = "";
    els.recentWrap.hidden = !list.length;
    for (const t of list) {
      const li = document.createElement("li");
      li.append(button(t, "chip", () => { els.q.value = t; run(true); }));
      els.recent.append(li);
    }
  }

  function renderEntities() {
    els.entities.textContent = "";
    els.entitiesWrap.hidden = !data.entities.length;
    for (const ent of data.entities) {
      const li = document.createElement("li");
      const b = button("", "chip", () => {
        els.q.value = ent.name.includes(" ") ? `"${ent.name}"` : ent.name;
        run(true);
        els.heading.focus();
      });
      b.append(ent.name);
      const c = document.createElement("span");
      c.className = "count";
      c.textContent = `${ent.mentions} mentions`;
      b.append(c);
      li.append(b);
      els.entities.append(li);
    }
  }

  function renderLibrary() {
    els.built.textContent = `Index built ${new Date(data.built).toLocaleString()}. ${data.documents.length} documents, ${data.pages.length} pages.`;
    for (const d of data.documents) {
      const opt = document.createElement("option");
      opt.value = d.id;
      opt.textContent = d.title;
      els.docFilter.append(opt);

      const li = document.createElement("li");
      const u = safeUrl(d.url);
      if (u) {
        const a = document.createElement("a");
        a.href = u; a.target = "_blank"; a.rel = "noopener noreferrer";
        a.textContent = d.title;
        li.append(a);
      } else li.append(d.title);
      li.append(` (${[d.publisher, d.date, `${d.pages} page${d.pages === 1 ? "" : "s"}`].filter(Boolean).join(", ")})`);
      const hash = document.createElement("div");
      hash.className = "hash";
      hash.textContent = `SHA-256: ${d.sha256}`;
      li.append(hash);
      els.library.append(li);
    }
  }

  function syncUrl(q, doc) {
    const p = new URLSearchParams();
    if (q.trim()) p.set("q", q.trim());
    if (doc) p.set("doc", doc);
    const s = p.toString();
    history.replaceState(null, "", s ? `?${s}` : location.pathname);
  }

  /* ---------- wiring ---------- */
  let timer = 0;
  els.q.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(() => run(false), 250); });
  els.form.addEventListener("submit", (e) => { e.preventDefault(); clearTimeout(timer); run(true); els.heading.focus(); });
  els.clear.addEventListener("click", () => { els.q.value = ""; run(false); els.q.focus(); });
  els.docFilter.addEventListener("change", () => run(false));
  els.sort.addEventListener("change", () => run(false));
  els.more.addEventListener("click", () => showMore(true));
  els.forgetRecent.addEventListener("click", () => {
    try { localStorage.removeItem(RECENT_KEY); } catch { /* ignore */ }
    renderRecent();
    els.q.focus();
  });
  document.addEventListener("keydown", (e) => {
    const tag = (e.target.tagName || "").toLowerCase();
    if (e.key === "/" && !["input", "textarea", "select"].includes(tag) && !e.target.isContentEditable) {
      e.preventDefault();
      els.q.focus();
      els.q.select();
    }
  });

  fetch("data/index.json", { cache: "no-cache" })
    .then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then((json) => {
      data = json;
      buildIndex();
      renderLibrary();
      renderEntities();
      renderRecent();
      const p = new URLSearchParams(location.search);
      if (p.get("doc") && docsById.has(p.get("doc"))) els.docFilter.value = p.get("doc");
      els.q.value = p.get("q") || "";
      run(false);
    })
    .catch(() => {
      els.status.textContent = "The document index could not be loaded. Refresh the page, or tell the site owner.";
    });
})();
