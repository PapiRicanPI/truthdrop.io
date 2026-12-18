#!/usr/bin/env python3
"""Build the Truthdrop search index from the documents folder.

Usage:
    python3 tools/build_index.py [documents_dir] [output_json]

Reads documents/sources.csv (columns: file,title,publisher,date,url,access,
and optionally case,type,research_url).
Only rows with access=public are indexed. Every other row is skipped and
reported, so restricted or confidential material never reaches the site.

Supports .pdf (uses `pdftotext` from poppler if installed, else pypdf), .txt and .md.
Text files use a line containing only "[[page N]]" or a form feed to mark pages.
Scanned PDFs with no text layer are reported; OCR them first with Tesseract.
The build fails if a file that is not public sits in the documents folder,
because the repository is public.
"""
import csv
import hashlib
import json
import re
import shutil
import subprocess
import sys
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DOCS_DIR = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "documents"
OUT = Path(sys.argv[2]) if len(sys.argv) > 2 else ROOT / "site" / "data" / "index.json"

ENTITY_STOP = {
    "The", "This", "That", "These", "Those", "A", "An", "In", "On", "At", "Of",
    "For", "And", "But", "Or", "It", "Its", "As", "By", "To", "From", "With",
    "Page", "Sample", "Section", "Table", "Figure", "Annex", "Note", "Mr", "Ms",
    "Mrs", "Dr", "If", "When", "We", "He", "She", "They", "Our", "His", "Her",
    "No", "Status", "Sources", "Source", "Logged", "Action", "Subjects", "Creator",
    "Channel", "Agency", "Location", "Date", "Violations", "Findings", "Summary",
}
ENTITY_RE = re.compile(r"\b([A-Z][a-zA-Z&\-']+(?:(?:[ \t]+(?:of|de|del|ng|and|the|for|with))*[ \t]+[A-Z][a-zA-Z&\-']+){1,4})\b")
# Acronyms like DSWD, but not words inside an ALL-CAPS phrase.
ACRONYM_RE = re.compile(r"(?<![A-Z] )(?<![A-Z]-)\b([A-Z]{3,8})\b(?! [A-Z]{2,})(?! - [A-Z])")


# Records published from the Vault admin (vlogger inquiries) must never carry
# contact details. The admin screens them before publishing; this is the
# second check, so a hand edit can't slip one into search either.
PII_GUARDED_DIRS = ("vlogger-inquiries/", "research-citations/")
# Research citations carry report and archive ids in their links (often 10+
# digits), so links and DOIs are left out of the check for that folder only.
LINKS_IGNORED_DIRS = ("research-citations/",)
LINK_RE = re.compile(r"https?://\S+|\b10\.\d{4,9}/\S+")
PII_PATTERNS = [
    ("email address", re.compile(r"[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}", re.I)),
    ("phone number", re.compile(r"(?:\+?63[\s.-]?|\b0)9\d{2}[\s.-]?\d{3}[\s.-]?\d{4}\b")),
    ("phone number", re.compile(r"\(0\d{1,2}\)\s?\d{3,4}[\s-]?\d{4}\b")),
    ("phone number", re.compile(r"\+\d{1,3}[\s.-]?\(?\d{1,4}\)?(?:[\s.-]?\d{2,4}){2,4}\b")),
    ("ID or account number", re.compile(r"\b\d{10,}\b")),
]


def personal_data(text: str) -> list[str]:
    found = []
    for kind, rx in PII_PATTERNS:
        for m in rx.finditer(text):
            label = f"{kind} {m.group(0).strip()!r}"
            if label not in found:
                found.append(label)
    return found


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def clean(text: str) -> str:
    text = text.replace("\u00ad", "")
    text = re.sub(r"-\n(?=[a-z])", "", text)  # re-join hyphenated line breaks
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def pdf_pages(path: Path) -> list[str]:
    if shutil.which("pdftotext") is None:
        # Cloudflare Pages' build image has no poppler; use pypdf instead
        # (installed from requirements.txt).
        from pypdf import PdfReader
        return [page.extract_text() or "" for page in PdfReader(str(path)).pages]
    out = subprocess.run(
        ["pdftotext", "-enc", "UTF-8", str(path), "-"],
        check=True, capture_output=True,
    ).stdout.decode("utf-8", "replace")
    pages = out.split("\f")
    if pages and not pages[-1].strip():
        pages.pop()
    return pages


def text_pages(path: Path) -> list[str]:
    raw = path.read_text(encoding="utf-8", errors="replace")
    if path.suffix.lower() == ".md":
        raw = re.sub(r"^#{1,6}\s+", "", raw, flags=re.M)  # drop Markdown heading marks
    if re.search(r"^\[\[page \d+\]\]\s*$", raw, flags=re.M):
        parts = re.split(r"^\[\[page \d+\]\]\s*$", raw, flags=re.M)
        return [p for p in parts if p.strip()] or [raw]
    return raw.split("\f")


def extract_entities(texts: list[str]) -> list[dict]:
    counts: Counter = Counter()
    doc_hits: dict[str, set] = {}
    for i, t in enumerate(texts):
        # Ignore all-caps banner lines (headers, stamps) so they don't become entities.
        kept = [ln for ln in t.splitlines() if not (ln.strip() and ln.upper() == ln and len(ln.split()) > 2)]
        flat = "\n".join(re.sub(r"[ \t]+", " ", ln) for ln in kept)
        found = set()
        for m in ENTITY_RE.finditer(flat):
            words = m.group(1).split()
            while words and words[0] in ENTITY_STOP:
                words = words[1:]
            while words and words[-1] in ENTITY_STOP:
                words = words[:-1]
            if len(words) < 2 or all(w.isupper() for w in words):
                continue
            found.add(" ".join(words))
        for m in ACRONYM_RE.finditer(flat):
            found.add(m.group(1))
        for name in found:
            counts[name] += flat.count(name)
            doc_hits.setdefault(name, set()).add(i)
    ranked = [
        {"name": n, "mentions": c, "documents": len(doc_hits[n])}
        for n, c in counts.items() if c >= (2 if len(texts) >= 5 else 1)
    ]
    ranked.sort(key=lambda e: (-e["documents"], -e["mentions"], e["name"]))
    # Drop a name that only ever appears inside a longer kept name.
    kept: list[dict] = []
    for e in sorted(ranked, key=lambda e: -len(e["name"])):
        if any(e["name"] in k["name"] and e["mentions"] <= k["mentions"] for k in kept):
            continue
        kept.append(e)
    kept.sort(key=lambda e: (-e["documents"], -e["mentions"], e["name"]))
    return kept[:40]


def main() -> int:
    manifest = DOCS_DIR / "sources.csv"
    if not manifest.exists():
        print(f"Missing {manifest}. See documents/README.md.", file=sys.stderr)
        return 1

    docs, pages_out, skipped, problems = [], [], [], []
    with manifest.open(newline="", encoding="utf-8") as f:
        rows = list(csv.DictReader(f))

    for row in rows:
        row = {k.strip(): (v or "").strip() for k, v in row.items() if k}
        name = row.get("file", "")
        access = row.get("access", "").lower()
        if access != "public":
            skipped.append(f"{name} (access={access or 'missing'})")
            if (DOCS_DIR / name).exists():
                problems.append(
                    f"{name}: marked {access or 'with no access level'} but the file is in the "
                    "documents folder. Move it out: this repository is public."
                )
            continue
        path = DOCS_DIR / name
        if not path.is_file():
            problems.append(f"{name}: file not found")
            continue
        suffix = path.suffix.lower()
        try:
            if suffix == ".pdf":
                pages = pdf_pages(path)
            elif suffix in (".txt", ".md"):
                pages = text_pages(path)
            else:
                problems.append(f"{name}: unsupported type {suffix}")
                continue
        except Exception as exc:  # noqa: BLE001
            problems.append(f"{name}: could not read ({exc})")
            continue

        pages = [clean(p) for p in pages]
        if name.startswith(PII_GUARDED_DIRS):
            text = "\n".join(pages)
            if name.startswith(LINKS_IGNORED_DIRS):
                text = LINK_RE.sub(" ", text)
            hits = personal_data(text)
            if hits:
                problems.append(f"{name}: personal data must not be published ({', '.join(hits)})")
                continue
        if not any(pages):
            problems.append(f"{name}: no text layer, run Tesseract OCR first")
            continue

        doc_id = f"d{len(docs) + 1}"
        docs.append({
            "id": doc_id,
            "file": name,
            "title": row.get("title") or path.stem,
            "publisher": row.get("publisher", ""),
            "date": row.get("date", ""),
            "url": row.get("url", ""),
            "case": row.get("case", ""),
            "type": row.get("type", ""),
            "research": row.get("research_url", ""),
            "sha256": sha256(path),
            "pages": len(pages),
        })
        for n, text in enumerate(pages, start=1):
            if text:
                pages_out.append({"doc": doc_id, "page": n, "text": text})

    by_doc: dict[str, list[str]] = {}
    for p in pages_out:
        by_doc.setdefault(p["doc"], []).append(p["text"])
    entities = extract_entities(["\n".join(v) for v in by_doc.values()])

    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps({
        "built": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "documents": docs,
        "pages": pages_out,
        "entities": entities,
    }, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    print(f"Indexed {len(docs)} public documents, {len(pages_out)} pages -> {OUT}")
    for s in skipped:
        print(f"  skipped (not public): {s}")
    for p in problems:
        print(f"  PROBLEM: {p}")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
