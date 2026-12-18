/* Truthdrop Evidence Search: static, no server, no tracking, no AI. */
(() => {
  "use strict";

  const PAGE_SIZE = 20;
  const RECENT_KEY = "truthdrop.recent";
  const STOP = new Set(("a an and are as at be but by for from has have in is it its of on or " +
    "that the their this to was were will with ng sa ang mga").split(" "));

  const $ = (id) => document.getElementById(id);
  const els = {
    form: $("search-form"), q: $("q"), clear: $("clear"),
    docFilter: $("doc-filter"), caseFilter: $("case-filter"), agencyFilter: $("agency-filter"),
    typeFilter: $("type-filter"), dateFrom: $("date-from"), dateTo: $("date-to"), sort: $("sort"),
    resetFilters: $("reset-filters"),
    status: $("status"), facets: $("facets"), results: $("results"), more: $("more"), heading: $("results-heading"),
    tools: $("result-tools"), copyAll: $("copy-all"), downloadCsv: $("download-csv"), copyLink: $("copy-search-link"),
    entitiesWrap: $("entities-wrap"), entities: $("entities"),
    recentWrap: $("recent-wrap"), recent: $("recent"), forgetRecent: $("forget-recent"),
    library: $("library"), built: $("built"), copyStatus: $("copy-status"),
  };
  const FILTERS = [
    ["doc", "docFilter"], ["case", "caseFilter"], ["agency", "agencyFilter"], ["type", "typeFilter"],
    ["from", "dateFrom"], ["to", "dateTo"], ["sort", "sort"],
  ];

  let data = null;
  let docsById = new Map();
  let folded = [];          // per page: folded text, same length as original
  let postings = new Map(); // term -> Map(pageIndex -> tf)
  let pageLen = [];
  let avgLen = 1;
  let lastHits = [];
  let lastQuery = null;
  let shown = 0;

  /* ---------- text helpers ---------- */
  // Lowercase and strip accents one character at a time so positions line up with the original.
  function fold(s) {
    let out = "";
    for (const ch of s) {
      let f = ch.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
      if (f.length !== ch.length) f = ch.length === 1 ? (f[0] || ch) : ch;
      out += f;
    }
    return out;
  }
  const tokenize = (s) => s.match(/[\p{L}\p{N}]+/gu) || [];
  const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : (w.endsWith("ch") ? "es" : "s")}`;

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

  /* ---------- query language ----------
     words            all must appear (AND)
     "exact phrase"   phrase match
     a OR b           either (also: a | b)
     -word, NOT word  exclude
     permit*          words starting with "permit"
  */
  function lex(raw) {
    const out = [];
    const re = /(-?)"([^"]*)"?|(\S+)/g;
    let m;
    while ((m = re.exec(raw))) {
      if (m[2] !== undefined) { if (m[2].trim()) out.push({ neg: m[1] === "-", kind: "phrase", text: m[2].trim() }); continue; }
      const w = m[3];
      if (w === "OR" || w === "|") { out.push({ op: "OR" }); continue; }
      if (w === "AND" || w === "&&") continue;
      if (w === "NOT") { out.push({ op: "NOT" }); continue; }
      const neg = w.length > 1 && w[0] === "-";
      const body = neg ? w.slice(1) : w;
      const prefix = /\*$/.test(body);
      const toks = tokenize(fold(body));
      if (!toks.length) continue;
      if (toks.length > 1) out.push({ neg, kind: "phrase", text: toks.join(" ") });
      else out.push({ neg, kind: prefix ? "prefix" : "term", text: toks[0] });
    }
    return out;
  }

  function parseQuery(raw) {
    const tokens = lex(raw);
    const clauses = [];   // AND of clauses; each clause is an OR list of atoms
    const excludes = [];
    let pendingOr = false, pendingNot = false, explicit = false;
    for (const t of tokens) {
      if (t.op === "OR") { pendingOr = clauses.length > 0; explicit = true; continue; }
      if (t.op === "NOT") { pendingNot = true; explicit = true; continue; }
      const atom = { kind: t.kind, text: fold(t.text) };
      if (t.neg || pendingNot) { excludes.push(atom); pendingNot = false; explicit = true; continue; }
      if (atom.kind === "term" && STOP.has(atom.text) && !pendingOr) continue;
      if (pendingOr) clauses[clauses.length - 1].push(atom);
      else clauses.push([atom]);
      pendingOr = false;
    }
    // While typing, the last bare word also matches longer words.
    const last = clauses.length && clauses[clauses.length - 1];
    if (last && !/\s$/.test(raw)) {
      const a = last[last.length - 1];
      if (a.kind === "term" && a.text.length >= 3) a.typing = true;
    }
    if (tokens.some((t) => t.kind === "phrase" || t.kind === "prefix")) explicit = true;
    return { clauses, excludes, explicit };
  }

  function atomTerms(atom) {
    if (atom.kind === "phrase") return tokenize(atom.text);
    if (atom.kind === "prefix" || atom.typing) {
      const list = [];
      for (const k of postings.keys()) if (k.startsWith(atom.text)) list.push(k);
      return list;
    }
    return [atom.text];
  }

  function atomRegex(atom) {
    if (atom.kind === "phrase") return new RegExp("(?<![\\p{L}\\p{N}])" + atom.text.split(/\s+/).map(escapeRe).join("[^\\p{L}\\p{N}]+") + "(?![\\p{L}\\p{N}])", "gu");
    const tail = atom.kind === "prefix" || atom.typing ? "[\\p{L}\\p{N}]*" : "(?![\\p{L}\\p{N}])";
    return new RegExp("(?<![\\p{L}\\p{N}])" + escapeRe(atom.text) + tail, "gu");
  }

  function atomPages(atom) {
    if (atom.kind === "phrase") {
      let set = null;
      for (const t of atomTerms(atom)) {
        const m = postings.get(t);
        if (!m) return new Set();
        set = set ? new Set([...set].filter((i) => m.has(i))) : new Set(m.keys());
      }
      const re = atomRegex(atom);
      return new Set([...(set || [])].filter((i) => { re.lastIndex = 0; return re.test(folded[i]); }));
    }
    const s = new Set();
    for (const t of atomTerms(atom)) for (const i of (postings.get(t) || new Map()).keys()) s.add(i);
    return s;
  }

  function bm25(i, terms, weight) {
    let s = 0;
    const N = folded.length;
    for (const t of terms) {
      const m = postings.get(t);
      const tf = m && m.get(i);
      if (!tf) continue;
      const idf = Math.log(1 + (N - m.size + 0.5) / (m.size + 0.5));
      s += weight * idf * (tf * 2.2) / (tf + 1.2 * (0.25 + 0.75 * pageLen[i] / avgLen));
    }
    return s;
  }

  function passesFilters(i, f) {
    const page = data.pages[i];
    const doc = docsById.get(page.doc);
    if (f.doc && page.doc !== f.doc) return false;
    if (f.case && doc.case !== f.case) return false;
    if (f.agency && doc.publisher !== f.agency) return false;
    if (f.type && doc.type !== f.type) return false;
    if (f.from && (!doc.date || doc.date < f.from)) return false;
    if (f.to && (!doc.date || doc.date.slice(0, f.to.length) > f.to)) return false;
    return true;
  }

  function search(raw) {
    const q = parseQuery(raw);
    if (!q.clauses.length) return { q, hits: [], loose: false };
    const f = currentFilters();
    const clauseSets = q.clauses.map((c) => {
      const s = new Set();
      for (const a of c) atomPages(a).forEach((i) => s.add(i));
      return s;
    });
    const excluded = new Set();
    for (const a of q.excludes) atomPages(a).forEach((i) => excluded.add(i));

    const score = (pages) => [...pages].filter((i) => !excluded.has(i) && passesFilters(i, f)).map((i) => {
      let s = 0;
      for (const c of q.clauses) for (const a of c) {
        const w = a.kind === "phrase" ? 2 : a.kind === "prefix" || a.typing ? 0.7 : 1;
        s += bm25(i, atomTerms(a), w);
      }
      return { i, score: s };
    });

    const all = clauseSets.reduce((acc, s) => new Set([...acc].filter((i) => s.has(i))));
    let hits = score(all);
    let loose = false;
    if (!hits.length && clauseSets.length > 1 && !q.explicit) {
      const any = new Set();
      clauseSets.forEach((s) => s.forEach((i) => any.add(i)));
      hits = score(any);
      loose = hits.length > 0;
    }
    return { q, hits, loose };
  }

  function sortHits(hits, mode) {
    const date = (h) => docsById.get(data.pages[h.i].doc).date || "";
    if (mode === "newest") hits.sort((a, b) => date(b).localeCompare(date(a)) || b.score - a.score);
    else if (mode === "oldest") hits.sort((a, b) => date(a).localeCompare(date(b)) || b.score - a.score);
    else if (mode === "document") hits.sort((a, b) => a.i - b.i);
    else hits.sort((a, b) => b.score - a.score);
    return hits;
  }

  /* ---------- highlighting and snippets ---------- */
  function matchRanges(i, q) {
    const text = folded[i];
    const ranges = [];
    for (const c of q.clauses) for (const a of c) {
      const re = atomRegex(a);
      let m;
      while ((m = re.exec(text))) { ranges.push([m.index, m.index + m[0].length]); if (!m[0].length) re.lastIndex++; }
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

  function windowAround(text, ranges, radius) {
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

  // The sentence holding the first match, cut at sentence ends, blank lines, list items and "Label:" lines.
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
    const cut = e - s > 320;
    if (cut) e = Math.max(at + 20, text.lastIndexOf(" ", s + 300));
    let quote = text.slice(s, e).replace(/\s+/g, " ").trim();
    if (s > 0 && !/^[A-Z0-9"“(]/.test(quote)) quote = "…" + quote;
    if (cut && !/[.!?"”)]$/.test(quote)) quote += "…";
    return quote;
  }

  function sourceLink(doc, page) {
    const u = safeUrl(doc.url);
    if (!u) return "";
    return /\.pdf($|[?#])/i.test(u) && !u.includes("#") ? `${u}#page=${page}` : u;
  }

  function citationParts(hit) {
    const page = data.pages[hit.i];
    const doc = docsById.get(page.doc);
    const ranges = matchRanges(hit.i, lastQuery.q);
    return { page, doc, ranges, quote: quoteFor(page.text, ranges), link: sourceLink(doc, page.page) };
  }

  function citationText({ doc, page, quote, link }) {
    const parts = [`“${quote}”`, `${doc.title}.`];
    const pub = [doc.publisher, doc.date].filter(Boolean).join(", ");
    if (pub) parts.push(pub + ".");
    parts.push(`Page ${page.page} of ${doc.pages}.`);
    if (link) parts.push(link);
    parts.push(`File SHA-256: ${doc.sha256}.`);
    return parts.join(" ");
  }

  /* ---------- URL state ---------- */
  function currentFilters() {
    const f = {};
    for (const [key, el] of FILTERS) f[key] = els[el].value;
    return f;
  }
  function searchUrl(hash) {
    const p = new URLSearchParams();
    if (els.q.value.trim()) p.set("q", els.q.value.trim());
    for (const [key, el] of FILTERS) if (els[el].value && !(key === "sort" && els[el].value === "relevance")) p.set(key, els[el].value);
    const s = p.toString();
    return location.origin + location.pathname + (s ? `?${s}` : "") + (hash ? `#${hash}` : "");
  }
  function syncUrl() { history.replaceState(null, "", searchUrl(location.hash.startsWith("#r-") ? location.hash.slice(1) : "")); }
  function readUrl() {
    const p = new URLSearchParams(location.search);
    els.q.value = p.get("q") || "";
    for (const [key, el] of FILTERS) {
      const v = p.get(key);
      if (v == null) continue;
      const node = els[el];
      if (node.tagName === "SELECT" && ![...node.options].some((o) => o.value === v)) continue;
      node.value = v;
    }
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

  async function copyText(text, btn, what) {
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch {
      const ta = document.createElement("textarea");
      ta.value = text; ta.setAttribute("readonly", ""); ta.className = "visually-hidden";
      document.body.append(ta); ta.select();
      try { ok = document.execCommand("copy"); } catch { ok = false; }
      ta.remove(); btn.focus();
    }
    els.copyStatus.textContent = ok ? `${what} copied.` : `Could not copy. Select the text and copy it.`;
    const note = btn.parentElement.querySelector(".copied");
    if (note) note.textContent = ok ? `${what} copied` : "Copy failed";
  }

  const resultId = (hit) => `r-${data.pages[hit.i].doc}-${data.pages[hit.i].page}`;

  function renderHit(hit, n) {
    const parts = citationParts(hit);
    const { page, doc, ranges, link } = parts;
    const text = page.text;
    const li = document.createElement("li");
    li.className = "result";
    li.id = resultId(hit);
    li.tabIndex = -1;

    const h = document.createElement("h3");
    h.textContent = `${n}. ${doc.title}, page ${page.page}`;
    const meta = document.createElement("p");
    meta.className = "meta";
    meta.textContent = [doc.publisher, doc.date, doc.type, doc.case && `Case ${doc.case}`, `page ${page.page} of ${doc.pages}`, plural(ranges.length, "match") + " on this page"].filter(Boolean).join(" · ");

    const snip = document.createElement("p");
    snip.className = "snippet";
    const [s, e] = windowAround(text, ranges, 160);
    if (s > 0) snip.append("…");
    appendHighlighted(snip, text, ranges, s, e);
    if (e < text.length) snip.append("…");

    const citeLabel = document.createElement("p");
    citeLabel.className = "visually-hidden";
    citeLabel.textContent = "Citation:";
    const cite = document.createElement("p");
    cite.className = "citation";
    const citation = citationText(parts);
    cite.textContent = citation;

    const full = document.createElement("div");
    full.className = "fulltext";
    full.id = `full-${hit.i}`;
    full.hidden = true;
    full.tabIndex = 0;
    full.setAttribute("role", "region");
    full.setAttribute("aria-label", `Full text of ${doc.title}, page ${page.page}`);

    const actions = document.createElement("div");
    actions.className = "actions";
    actions.append(button("Copy citation", "btn primary small", (ev) => copyText(citation, ev.currentTarget, "Citation")));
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
    actions.append(button("Copy link to this result", "btn small", (ev) => copyText(searchUrl(li.id), ev.currentTarget, "Link")));
    if (link) {
      const a = document.createElement("a");
      a.className = "btn small";
      a.href = link;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.textContent = "Open original source (new tab)";
      actions.append(a);
    }
    const research = researchLink(doc);
    if (research) actions.append(research);
    const copied = document.createElement("span");
    copied.className = "copied";
    copied.setAttribute("aria-hidden", "true");
    actions.append(copied);

    li.append(h, meta, snip, citeLabel, cite, actions, full);
    return li;
  }

  // Optional link to the case's research notebook (an outside tool, not evidence).
  function researchLink(doc, cls) {
    const u = safeUrl(doc.research);
    if (!u) return null;
    const a = document.createElement("a");
    a.className = cls || "btn small research";
    a.href = u;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.textContent = /notebooklm\.google\.com$/.test(new URL(u).hostname) ? "Deeper research in NotebookLM (new tab)" : "Deeper research notes (new tab)";
    return a;
  }

  function showMore(focusFirst, until) {
    const frag = document.createDocumentFragment();
    const end = Math.min(lastHits.length, Math.max(shown + PAGE_SIZE, until || 0));
    let first = null;
    for (let k = shown; k < end; k++) {
      const li = renderHit(lastHits[k], k + 1);
      if (!first) first = li;
      frag.append(li);
    }
    els.results.append(frag);
    shown = end;
    els.more.hidden = shown >= lastHits.length;
    els.more.textContent = `Show more results (${lastHits.length - shown} left)`;
    if (focusFirst && first) first.focus();
  }

  function renderFacets() {
    els.facets.textContent = "";
    const counts = new Map();
    for (const h of lastHits) { const d = data.pages[h.i].doc; counts.set(d, (counts.get(d) || 0) + 1); }
    if (counts.size < 2 || els.docFilter.value) return;
    const label = document.createElement("p");
    label.className = "chip-title";
    label.textContent = "Narrow to one document:";
    const ul = document.createElement("ul");
    ul.className = "chips";
    for (const [id, n] of [...counts].sort((a, b) => b[1] - a[1])) {
      const li = document.createElement("li");
      const b = button("", "chip", () => { els.docFilter.value = id; run(false); els.heading.focus(); });
      b.append(docsById.get(id).title);
      const c = document.createElement("span");
      c.className = "count";
      c.textContent = plural(n, "page");
      b.append(c);
      li.append(b);
      ul.append(li);
    }
    els.facets.append(label, ul);
  }

  function activeFilterText() {
    const f = currentFilters();
    const parts = [];
    if (f.doc) parts.push(`document “${docsById.get(f.doc).title}”`);
    if (f.case) parts.push(`case ${f.case}`);
    if (f.agency) parts.push(f.agency);
    if (f.type) parts.push(f.type);
    if (f.from) parts.push(`from ${f.from}`);
    if (f.to) parts.push(`to ${f.to}`);
    return parts.length ? ` Filtered by ${parts.join(", ")}.` : "";
  }

  function run(record) {
    if (!data) return;
    const raw = els.q.value;
    syncUrl();
    document.dispatchEvent(new Event("truthdrop:query"));
    els.results.textContent = "";
    els.facets.textContent = "";
    shown = 0;
    lastHits = [];
    els.tools.hidden = true;
    els.more.hidden = true;
    if (!raw.trim()) {
      els.status.textContent = `Type a word, name or phrase to search ${plural(data.documents.length, "document")} (${plural(data.pages.length, "page")}).${activeFilterText()}`;
      return;
    }
    const res = search(raw);
    lastQuery = res;
    const shownQ = raw.includes('"') ? raw.trim() : `“${raw.trim()}”`;
    if (!res.q.clauses.length) {
      els.status.textContent = "Add at least one word to look for. Excluded words alone can't be searched.";
      return;
    }
    lastHits = sortHits(res.hits, els.sort.value);
    if (!lastHits.length) {
      els.status.textContent = `No pages match ${shownQ}.${activeFilterText()} Try fewer words, check spelling, use OR, or reset the filters.`;
      return;
    }
    const docCount = new Set(lastHits.map((h) => data.pages[h.i].doc)).size;
    els.status.textContent = `${plural(lastHits.length, "page")} in ${plural(docCount, "document")} match ${shownQ}.${activeFilterText()}` +
      (res.loose ? " No page has every word, so pages with any of the words are shown." : "");
    els.tools.hidden = false;
    renderFacets();
    showMore(false);
    if (record) remember(raw.trim());
  }

  /* ---------- exports ---------- */
  function csvCell(v) { return `"${String(v ?? "").replace(/"/g, '""')}"`; }
  function downloadCsv() {
    const rows = [["rank", "title", "publisher", "date", "type", "case", "page", "pages", "quote", "source_url", "sha256"]];
    lastHits.forEach((h, k) => {
      const { doc, page, quote, link } = citationParts(h);
      rows.push([k + 1, doc.title, doc.publisher, doc.date, doc.type, doc.case, page.page, doc.pages, quote, link, doc.sha256]);
    });
    const csv = "\ufeff" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    const slug = els.q.value.trim().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 40) || "search";
    a.href = url;
    a.download = `truthdrop-${slug}.csv`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    els.copyStatus.textContent = `Downloaded ${plural(lastHits.length, "citation")} as a spreadsheet file.`;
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
      li.append(button(t, "chip", () => { els.q.value = t; run(true); els.heading.focus(); }));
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
      c.textContent = plural(ent.mentions, "mention");
      b.append(c);
      li.append(b);
      els.entities.append(li);
    }
  }

  function fillSelect(select, values, labelFor) {
    for (const v of values) {
      const opt = document.createElement("option");
      opt.value = v;
      opt.textContent = labelFor ? labelFor(v) : v;
      select.append(opt);
    }
    select.closest(".field").hidden = values.length === 0;
  }

  function renderLibrary() {
    els.built.textContent = `Index built ${new Date(data.built).toLocaleString()}. ${plural(data.documents.length, "document")}, ${plural(data.pages.length, "page")}.`;
    const uniq = (k) => [...new Set(data.documents.map((d) => d[k]).filter(Boolean))].sort();
    fillSelect(els.docFilter, data.documents.map((d) => d.id), (id) => docsById.get(id).title);
    fillSelect(els.caseFilter, uniq("case"));
    fillSelect(els.agencyFilter, uniq("publisher"));
    fillSelect(els.typeFilter, uniq("type"));
    for (const d of data.documents) {
      const li = document.createElement("li");
      const u = safeUrl(d.url);
      if (u) {
        const a = document.createElement("a");
        a.href = u; a.target = "_blank"; a.rel = "noopener noreferrer";
        a.textContent = d.title;
        li.append(a);
      } else li.append(d.title);
      li.append(` (${[d.publisher, d.date, d.type, plural(d.pages, "page")].filter(Boolean).join(", ")})`);
      const hash = document.createElement("div");
      hash.className = "hash";
      hash.textContent = `SHA-256: ${d.sha256}`;
      li.append(hash);
      const research = researchLink(d, "btn small research");
      if (research) { const wrap = document.createElement("div"); wrap.className = "actions"; wrap.append(research); li.append(wrap); }
      els.library.append(li);
    }
  }

  function jumpToHash() {
    const id = decodeURIComponent(location.hash.slice(1));
    if (!id.startsWith("r-")) return;
    const k = lastHits.findIndex((h) => resultId(h) === id);
    if (k < 0) return;
    if (k >= shown) showMore(false, k + 1);
    const el = document.getElementById(id);
    if (el) { el.scrollIntoView({ block: "start" }); el.focus({ preventScroll: true }); }
  }

  /* ---------- wiring ---------- */
  let timer = 0;
  els.q.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(() => run(false), 250); });
  els.form.addEventListener("submit", (e) => { e.preventDefault(); clearTimeout(timer); run(true); els.heading.focus(); });
  els.clear.addEventListener("click", () => { els.q.value = ""; run(false); els.q.focus(); });
  for (const [, el] of FILTERS) els[el].addEventListener("change", () => run(false));
  els.resetFilters.addEventListener("click", () => {
    for (const [key, el] of FILTERS) els[el].value = key === "sort" ? "relevance" : "";
    run(false);
  });
  els.more.addEventListener("click", () => showMore(true));
  els.copyAll.addEventListener("click", (ev) => copyText(lastHits.map((h) => citationText(citationParts(h))).join("\n\n"), ev.currentTarget, "Citations"));
  els.downloadCsv.addEventListener("click", downloadCsv);
  els.copyLink.addEventListener("click", (ev) => copyText(searchUrl(""), ev.currentTarget, "Search link"));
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
      readUrl();
      run(false);
      jumpToHash();
    })
    .catch(() => {
      els.status.textContent = "The document index could not be loaded. Refresh the page, or tell the site owner.";
    });
})();
