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

3. Push to `main`. The site rebuilds itself in about a minute.

Rules:

- **Public documents only.** This repository is public. Restricted or confidential
  material must stay outside it. The build stops if a non-public file is found here.
- **Scanned PDFs** need a text layer first. Free, self-hosted option:
  `brew install ocrmypdf` then `ocrmypdf input.pdf output.pdf` (it uses Tesseract).
- Text files can mark pages with a line `[[page 2]]`.
- The `SAMPLE` files are for testing. Delete them and their `sources.csv` lines
  before launch.
