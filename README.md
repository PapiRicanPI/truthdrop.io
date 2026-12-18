# Truthdrop Evidence Search

A free, static search tool for The Vault Investigates. Subscribers search public
documents and get an exact citation for every result: document title, publisher,
date, page, the quoted sentence, a link to the original, and the file's SHA-256
fingerprint so anyone can verify they hold the same file.

- No server, database or paid service. Hosted free on Cloudflare Pages, members-only behind Cloudflare Access (see [docs/MEMBERS-ONLY-SETUP.md](docs/MEMBERS-ONLY-SETUP.md)).
- No AI summaries (not yet approved). Results are the documents' own text.
- No tracking or analytics. Recent searches are kept only on the reader's device,
  with a button to forget them.
- Accessibility: WCAG 2.2 AA (checked with axe-core in light and dark mode), 44px+
  targets, works by keyboard, voice control or touch, search-as-you-type,
  tap-to-search names, press `/` to jump to the search box, no time limits,
  no drag and drop.

## Search tips

- `dswd license` finds pages with all the words.
- `"care facility"` matches the exact phrase.
- `shelter OR facility` matches either; `-youtube` or `NOT youtube` leaves pages out.
- `licens*` matches license, licensed, licensing.
- Filters: case, agency/publisher, document type, document, date range; sort by relevance, date or page order.
- "Narrow to one document" buttons show where the matches are.
- Copy all citations, download them as a spreadsheet (CSV), or copy a link to the search or to one result.
- A case can carry a "Deeper research" link (e.g. a shared NotebookLM notebook) via `research_url` in `sources.csv`. It is an outside AI tool, labelled as such.

## Adding documents

See [documents/README.md](documents/README.md).

## Run it on your own computer

```bash
python3 tools/build_index.py
cd site && python3 -m http.server 8000
```

Then open http://localhost:8000.

## Layout

```
documents/          source files + sources.csv (public only)
tools/build_index.py  turns documents into site/data/index.json
site/               the web pages: search (index.html), records requests (foia.html), how to search (help.html), site map (sitemap.html)
.github/workflows/  checks the index builds on every push (Cloudflare Pages publishes it)
```

## What's next (not in this launch)

Restricted and confidential tiers, logins, server-side access control, the
Postgres/MinIO evidence store, Tesseract OCR pipeline and audit logging from the
full Truthdrop plan.
