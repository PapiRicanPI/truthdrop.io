/* "Search outside sources": links that open other free search services in a new tab
   with the current search words filled in. Nothing is sent until the reader taps one.
   To change a source, edit this list. {q} is replaced by the encoded search words. */
(() => {
  "use strict";
  const SOURCES = [
    { group: "Web", items: [
      { name: "SearXNG (open-source metasearch, searx.be)", url: "https://searx.be/search?q={q}" },
      { name: "DuckDuckGo", url: "https://duckduckgo.com/?q={q}" },
      { name: "Wikipedia", url: "https://en.wikipedia.org/w/index.php?search={q}" },
    ]},
    { group: "Philippine government", items: [
      { name: "Official Gazette", url: "https://www.officialgazette.gov.ph/?s={q}" },
      { name: "eFOI: browse past requests (search on the site)", url: "https://www.foi.gov.ph/requests/", noQuery: true },
    ]},
    { group: "News coverage", items: [
      { name: "GDELT world news archive", url: "https://api.gdeltproject.org/api/v2/doc/doc?query={q}&mode=artlist&format=html&maxrecords=75&sort=datedesc" },
    ]},
    { group: "Documents and records requests", items: [
      { name: "DocumentCloud public documents", url: "https://www.documentcloud.org/app?q={q}" },
      { name: "MuckRock FOIA requests", url: "https://www.muckrock.com/foi/list/?q={q}" },
      { name: "Internet Archive", url: "https://archive.org/search?query={q}" },
      { name: "Wayback Machine (type a web address)", url: "https://web.archive.org/web/*/{raw}*", wayback: true },
    ]},
    { group: "Companies and courts", items: [
      { name: "OpenCorporates company registry", url: "https://opencorporates.com/companies?q={q}" },
      { name: "CourtListener US court records", url: "https://www.courtlistener.com/?q={q}" },
    ]},
  ];

  const q = document.getElementById("q");
  const wrap = document.getElementById("outside-links");
  const hint = document.getElementById("outside-hint");
  if (!q || !wrap) return;

  const links = [];
  for (const g of SOURCES) {
    const h = document.createElement("h3");
    h.className = "chip-title";
    h.textContent = g.group;
    const ul = document.createElement("ul");
    ul.className = "outside-list";
    for (const s of g.items) {
      const li = document.createElement("li");
      const a = document.createElement("a");
      a.className = "btn small outside";
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.referrerPolicy = "no-referrer";
      li.append(a);
      ul.append(li);
      links.push({ a, s });
    }
    wrap.append(h, ul);
  }

  // Truthdrop-only syntax (minus, NOT, wildcards) is passed through as typed;
  // most engines understand quotes, OR and minus.
  function update() {
    const words = q.value.trim();
    for (const { a, s } of links) {
      let href = s.url;
      if (s.wayback) {
        const addr = words.replace(/^https?:\/\//i, "").split(/\s+/)[0] || "";
        href = /^[\w.-]+\.[a-z]{2,}/i.test(addr) ? s.url.replace("{raw}", encodeURI(addr)) : "https://web.archive.org/";
      } else if (!s.noQuery) {
        href = s.url.replace("{q}", encodeURIComponent(words));
      }
      a.href = href;
      a.textContent = (words && !s.noQuery && !(s.wayback && href === "https://web.archive.org/")) ? `${s.name}: “${words}” (new tab)` : `${s.name} (new tab)`;
    }
    hint.textContent = words ? `Buttons below will send “${words}” to that site.` : "Type in the search box first, or tap a source to open its own search page.";
  }
  q.addEventListener("input", update);
  q.form && q.form.addEventListener("submit", update);
  document.addEventListener("truthdrop:query", update); // fired by app.js on every search
  update();
})();
