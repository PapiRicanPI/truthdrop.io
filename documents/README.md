# Adding documents

1. Put the file (PDF, .txt or .md) in this folder.
2. Add one line for it to `sources.csv`:

   | column    | what to put                                            |
   |-----------|--------------------------------------------------------|
   | file      | the file name, exactly                                  |
   | title     | the document's title                                    |
   | publisher | who issued it (agency, outlet, court)                   |
   | date      | YYYY-MM-DD                                              |
   | url       | where the public original lives (used in citations)     |
   | access    | `public` (only public files are searchable)             |
   | case      | optional case ID, e.g. `CASE-0001-BENCHTV`              |
   | type      | optional: Case file, Government release, Regulation, Court record, News |
   | research_url | optional NotebookLM (or other) link for deeper research |

3. Push to `main`. The site rebuilds itself in about a minute.

Rules:

- **Public documents only.** This repository is public. Restricted or confidential
  material must stay outside it. The build stops if a non-public file is found here.
- **Scanned PDFs** need a text layer first. Free, self-hosted option:
  `brew install ocrmypdf` then `ocrmypdf input.pdf output.pdf` (it uses Tesseract).
- Text files can mark pages with a line `[[page 2]]`.

## Records published from the Vault admin

Vlogger inquiry records arrive in `vlogger-inquiries/` when an admin taps
**Publish** on vet.thevaultinvestigates.cloud/admin/vlogger-inquiries. Each
publish is one commit with the document and its `sources.csv` row
(case `Seeds of Fire`, type `Vlogger inquiry`). Removing it in the admin
deletes both.

- Only public-safe fields are sent: creator, channel, platform, subscribers,
  evidence tier, agency, action date, inquiry status and dates, a reviewed
  summary and, if chosen, the on-record letter. Email and internal notes never are.
- Tier 3 (under investigation) records can't be published.
- The build fails if a file in `vlogger-inquiries/` contains an email address,
  phone number or long ID number, so the live site keeps its last good version.

Research citations arrive in `research-citations/` when an admin taps **Send to
Truthdrop** in Creator Scan's Creator files (case `Research library`). Only the
bibliographic record goes in: title, authors, outlet, date, DOI or link, and an
optional public note. Paywalled sources are linked, never copied. The same
personal-data check runs on this folder, except that numbers inside links and
DOIs (report and archive ids) are allowed.
