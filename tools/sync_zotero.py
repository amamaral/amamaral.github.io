#!/usr/bin/env python3
"""Sync publications into Quarto stub pages — from Zotero (live) or BibTeX (bootstrap).

Sources (auto-detected; override with --source):
  * zotero  — Zotero 7 local HTTP API. Enable in Zotero:
              Settings ▸ Advanced ▸ "Allow other applications on this computer to
              communicate with Zotero" (server at http://localhost:23119). Live sync,
              including media attachments (graphical abstracts, conference logos).
  * bibtex  — the committed .bib files (deterministic bootstrap / CI fallback).

For each work it writes:
    publications/<kind>/<citekey>/index.qmd            (front matter + abstract + DOI button)
    publications/<kind>/<citekey>/thumbnail.<ext>      (copied image, when available)
and refreshes publications/references.bib + publications/conferences.bib (citation layer).

Featured papers (shown on the home page) come from publications/featured.yml — a simple
list of citekeys. If that file is absent, the top-N papers by year are used.

Safe as a Quarto pre-render hook: if it cannot import deps or reach a source, it warns and
exits 0, leaving the committed stubs in place.

Usage:
    python tools/sync_zotero.py                 # auto: Zotero if reachable, else BibTeX
    python tools/sync_zotero.py --source bibtex
    python tools/sync_zotero.py --source zotero
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PUB = ROOT / "publications"

KINDS = {
    "paper": {
        "bib": ROOT / "papers" / "bibtex_list.bib",
        "thumbs": ROOT / "papers" / "thumbnails",
        "out": PUB / "papers",
        "collection": "Website/Papers",
        "snapshot": PUB / "references.bib",
    },
    "conference": {
        "bib": ROOT / "conferences" / "bibtex_list.bib",
        "thumbs": ROOT / "conferences" / "thumbnails",
        "out": PUB / "conferences",
        "collection": "Website/Conferences",
        "snapshot": PUB / "conferences.bib",
    },
}

ZOTERO_LOCAL = "http://localhost:23119"
IMG_EXTS = (".jpg", ".jpeg", ".png", ".webp")
OWNER_SURNAME = "Amaral"
FEATURED_YML = PUB / "featured.yml"
DEFAULT_FEATURED_COUNT = 4
MONTHS = {m: i for i, m in enumerate(
    ["jan", "feb", "mar", "apr", "may", "jun",
     "jul", "aug", "sep", "oct", "nov", "dec"], start=1)}


# --------------------------------------------------------------------------- helpers

def read_text_any(path: Path) -> str:
    for enc in ("utf-8", "cp1252", "latin-1"):
        try:
            return path.read_text(encoding=enc)
        except UnicodeDecodeError:
            continue
    return path.read_text(encoding="utf-8", errors="replace")


def clean_tex(s: str, keep_math: bool = False) -> str:
    """Strip leftover LaTeX from BibTeX fields. With keep_math=True, `$...$` spans are
    preserved verbatim (so MathJax can render real math in titles/abstracts); otherwise
    inline math is unwrapped (used for venue strings that only abuse math for punctuation)."""
    if not s:
        return ""
    stash = []
    if keep_math:
        def _stash(m):
            stash.append(m.group(0))
            return f"\x00{len(stash) - 1}\x00"
        s = re.sub(r"\$[^$]*\$", _stash, s)
    s = (s.replace("\\&", "&").replace("\\%", "%").replace("\\_", "_")
           .replace("\\#", "#").replace("\\$", "$"))
    s = s.replace("\\mathsemicolon", ";").replace("\\textendash", "–").replace("\\textemdash", "—")
    if not keep_math:
        s = re.sub(r"\$([^$]*)\$", r"\1", s)   # unwrap inline math (venue only)
    s = re.sub(r"\\[a-zA-Z]+", "", s)           # drop remaining \commands (outside math)
    s = s.replace("{", "").replace("}", "")     # drop stray braces
    s = s.replace("&amp;", "&")                  # collapse double-encoded ampersand
    if keep_math:
        s = re.sub(r"\x00(\d+)\x00", lambda m: stash[int(m.group(1))], s)
    return re.sub(r"\s+", " ", s).strip()


def norm_name(name: str) -> str:
    name = name.strip()
    if "," in name:
        last, first = (p.strip() for p in name.split(",", 1))
        name = f"{first} {last}".strip()
    return re.sub(r"\s+", " ", name)


def split_authors(raw: str) -> list[str]:
    return [norm_name(n) for n in re.split(r"\s+and\s+", raw or "") if n.strip()]


def format_author_list(authors: list[str]) -> str:
    """Inline author list: 'A', 'A and B', or 'A, B, and C'."""
    authors = [a for a in authors if a]
    if len(authors) <= 1:
        return authors[0] if authors else ""
    if len(authors) == 2:
        return f"{authors[0]} and {authors[1]}"
    return ", ".join(authors[:-1]) + f", and {authors[-1]}"


def split_keywords(raw: str) -> list[str]:
    parts = re.split(r"[;,]", raw or "")
    seen, out = set(), []
    for p in parts:
        t = re.sub(r"\s+", " ", p.strip()).lower()
        if t and t not in seen:
            seen.add(t)
            out.append(t)
    return out


# Curated research-area categories — collapses the sprawling BibTeX keyword dumps
# (30+ one-off terms) into a small, meaningful set. In Zotero (live) mode the item's
# own tags are used instead, so this only shapes the BibTeX bootstrap.
CURATED_CATEGORIES = [
    ("nonlinear optics",           ["nonlinear optic", "nonlinear optical", "nonlinear refraction",
                                     "self-focus", "z-scan", "refractive index"]),
    ("structured light",           ["optical vort", "orbital angular", "topological charge",
                                     "physical optics", "beam shap"]),
    ("nonlinear scattering",       ["nonlinear scatter", "stimulated scatter", "light scatter",
                                     "hyper-rayleigh", "hyper rayleigh"]),
    ("rare-earth photonics",       ["rare-earth", "rare earth", "nanothermometr", "upconver",
                                     "luminescen", "nanooptic"]),
    ("second-harmonic generation", ["second harmonic", "second-harmonic", "shg", "dichalcogenide"]),
    ("plasmonics",                 ["plasmon"]),
    ("instrumentation",            ["magnetometer", "nanodiamond", "microcontroller", "instrument", "arduino"]),
]


def curate_categories(keywords: list[str]) -> list[str]:
    joined = " ; ".join(keywords).lower()
    return [canon for canon, needles in CURATED_CATEGORIES if any(n in joined for n in needles)]


def month_num(raw: str) -> int | None:
    if not raw:
        return None
    m = re.sub(r"[^a-z]", "", raw.lower())[:3]
    return MONTHS.get(m)


def iso_date(year, month) -> str | None:
    if not year:
        return None
    mm = month_num(month) or 1
    return f"{int(year):04d}-{mm:02d}-01"


def thumb_stem(file_field: str) -> str | None:
    """Extract the base filename from a JabRef `file` field like ':Name.pdf:PDF'."""
    if not file_field:
        return None
    for part in file_field.split(":"):
        part = part.strip()
        if "." in part and part:
            return os.path.splitext(os.path.basename(part))[0]
    return os.path.splitext(os.path.basename(file_field.strip()))[0] or None


def thumb_index(thumbs_dir: Path) -> dict[str, Path]:
    idx = {}
    if thumbs_dir.is_dir():
        for p in sorted(thumbs_dir.iterdir()):
            if p.suffix.lower() in IMG_EXTS:
                idx.setdefault(p.stem.lower(), p)  # first wins (.jpg sorts before .png)
    return idx


def resolve_thumb(stem: str | None, index: dict[str, Path]) -> Path | None:
    if not stem:
        return None
    return index.get(stem.lower())


def slug_key(citekey: str) -> str:
    """Filesystem/URL-safe folder name from a citekey (some BibTeX keys contain ':')."""
    return re.sub(r"[^A-Za-z0-9_-]+", "-", citekey).strip("-") or "item"


def y(value) -> str:
    """YAML-safe scalar via JSON (JSON strings are valid YAML double-quoted scalars)."""
    return json.dumps(value, ensure_ascii=False)


def doi_link(work: dict) -> str | None:
    if work.get("doi"):
        return "https://doi.org/" + work["doi"].strip().lstrip("/")
    return work.get("url") or None


# --------------------------------------------------------------------------- rendering

def write_stub(work: dict, out_root: Path, featured: bool) -> None:
    out = out_root / slug_key(work["citekey"])
    out.mkdir(parents=True, exist_ok=True)

    image_field = None
    src = work.get("image_src")
    if src and Path(src).exists():
        dest = out / ("thumbnail" + Path(src).suffix.lower())
        shutil.copyfile(src, dest)
        image_field = dest.name

    # Reference: "Journal Vol, Pages (Year)". If the BibTeX entry has no pages field (common
    # for APS/Optica article-number papers), fall back to the article number in the DOI.
    page = (work.get("pages") or "").strip()
    if not page and work.get("doi"):
        seg = work["doi"].rstrip("/").split(".")[-1]
        if re.fullmatch(r"\d{3,}", seg):
            page = seg
    cite = work.get("venue", "")
    if work.get("volume"):
        cite += f" {work['volume']}"
    if page:
        cite += f", {page}"
    if work.get("year"):
        cite += f" ({work['year']})"
    cite = cite.strip()

    fm = ["---", f"title: {y(work['title'])}"]
    if work.get("authors"):
        fm.append("author:")
        fm += [f"  - {y(a)}" for a in work["authors"]]
    if iso_date(work.get("year"), work.get("month")):
        fm.append(f"date: {y(iso_date(work.get('year'), work.get('month')))}")
    if work.get("keywords"):
        fm.append("categories: [" + ", ".join(y(k) for k in work["keywords"]) + "]")
    if cite:
        fm.append(f"description: {y(cite)}")
    if image_field:
        fm.append(f"image: {y(image_field)}")
    if work.get("doi"):
        fm.append(f"doi: {y(work['doi'])}")
    fm.append(f"venue: {y(work.get('venue') or '')}")
    fm.append(f"featured: {'true' if featured else 'false'}")
    fm.append("---")

    # Body: publisher button near the top, then a two-column Optica-style layout
    # (graphical-abstract aside + abstract main). Pandoc parses markdown inside the divs.
    link = doi_link(work)
    body = ["", '<div class="paper-header">']
    authors_inline = format_author_list(work.get("authors", []))
    if authors_inline:
        body.append(f'<p class="paper-authors">{authors_inline}</p>')
    if work.get("doi"):
        body.append(f'<p class="paper-doi">DOI: <a href="https://doi.org/{work["doi"]}" '
                    f'target="_blank" rel="noopener">{work["doi"]}</a></p>')
    if link:
        label = "Read from publisher" if work.get("doi") else "View source"
        body.append(f'<a class="btn btn-primary paper-cta" href="{link}" target="_blank" '
                    f'rel="noopener">{label} <span aria-hidden="true">→</span></a>')
    body += ["</div>", ""]
    body.append("::: {.grid .paper-layout}")
    if image_field:
        body.append("::: {.g-col-12 .g-col-md-4 .paper-aside}")
        body.append(f'<img src="{image_field}" alt="Graphical abstract" class="paper-figure-img" />')
        body.append('<figcaption class="paper-figcaption">Graphical abstract</figcaption>')
        body.append(":::")
    body.append("::: {.g-col-12 .g-col-md-8 .paper-main}")
    body.append("")
    body.append("## Abstract")
    body.append("")
    body.append(work.get("abstract") or "*No abstract available.*")
    body.append("")
    body.append(":::")
    body.append(":::")
    body.append("")

    (out / "index.qmd").write_text("\n".join(fm) + "\n" + "\n".join(body), encoding="utf-8")


def load_featured() -> list[str] | None:
    if not FEATURED_YML.exists():
        return None
    keys = []
    for line in read_text_any(FEATURED_YML).splitlines():
        m = re.match(r"\s*-\s*(\S+)", line)
        if m:
            keys.append(m.group(1).strip().strip('"').strip("'"))
    return keys


def write_featured_template(paper_keys_by_year: list[str]) -> None:
    top = paper_keys_by_year[:DEFAULT_FEATURED_COUNT]
    lines = [
        "# Curated citekeys shown in the 'Featured' section on the home page.",
        "# Edit this list; if the file is removed, the top papers by year are used.",
        *[f"- {k}" for k in top],
        "",
    ]
    FEATURED_YML.write_text("\n".join(lines), encoding="utf-8")


# --------------------------------------------------------------------------- bibtex source

def parse_bibtex(kind: str) -> list[dict]:
    import bibtexparser
    from bibtexparser.bparser import BibTexParser
    from bibtexparser.customization import convert_to_unicode

    cfg = KINDS[kind]
    parser = BibTexParser(common_strings=True)
    parser.customization = convert_to_unicode
    parser.ignore_nonstandard_types = False
    db = bibtexparser.loads(read_text_any(cfg["bib"]), parser=parser)
    index = thumb_index(cfg["thumbs"])

    works = []
    for e in db.entries:
        e = {k.lower(): v for k, v in e.items()}  # normalize old/new JabRef casing
        venue = e.get("journal") or e.get("booktitle") or e.get("publisher") or ""
        works.append({
            "citekey": e.get("id", "").strip(),
            "kind": kind,
            "title": clean_tex(e.get("title", "Untitled"), keep_math=True),
            "authors": split_authors(e.get("author", "")),
            "year": int(e["year"]) if e.get("year", "").strip().isdigit() else None,
            "month": e.get("month"),
            "venue": clean_tex(venue),
            "volume": e.get("volume", "").strip(),
            "number": e.get("number", "").strip(),
            "pages": e.get("pages", "").strip().replace("--", "–"),
            "doi": (e.get("doi") or "").strip(),
            "url": (e.get("url") or e.get("eprint") or "").strip(),
            "abstract": clean_tex(e.get("abstract", ""), keep_math=True),
            "keywords": curate_categories(split_keywords(e.get("keywords", ""))),
            "image_src": resolve_thumb(thumb_stem(e.get("file", "")), index),
        })
    return works


# --------------------------------------------------------------------------- zotero source

def zotero_reachable() -> bool:
    try:
        req = urllib.request.Request(ZOTERO_LOCAL + "/api/", method="GET")
        with urllib.request.urlopen(req, timeout=1.5):
            return True
    except Exception:
        return False


def fetch_zotero(kind: str) -> list[dict]:
    """Live sync via the Zotero 7 local API (untested in CI — validate against your library)."""
    from pyzotero import zotero

    cfg = KINDS[kind]
    zot = zotero.Zotero("0", "user", local=True)

    # resolve the (possibly nested) collection by its last path segment
    want = cfg["collection"].split("/")[-1].lower()
    col_key = next((c["key"] for c in zot.everything(zot.collections())
                    if c["data"]["name"].lower() == want), None)
    if col_key is None:
        raise RuntimeError(f"Zotero collection {cfg['collection']!r} not found")

    works = []
    for it in zot.everything(zot.collection_items_top(col_key)):
        d = it["data"]
        creators = [f"{c.get('firstName', '')} {c.get('lastName', c.get('name', ''))}".strip()
                    for c in d.get("creators", []) if c.get("creatorType") == "author"]
        year = None
        my = re.search(r"(\d{4})", d.get("date", ""))
        if my:
            year = int(my.group(1))
        surname = (creators[0].split()[-1] if creators else "anon")
        citekey = re.sub(r"\W+", "", f"{surname}{year or ''}") or it["key"]

        image_src = None
        for ch in zot.children(it["key"]):
            cd = ch["data"]
            if cd.get("itemType") == "attachment" and \
               (cd.get("contentType", "").startswith("image/") or
                Path(cd.get("filename", "")).suffix.lower() in IMG_EXTS):
                try:
                    ext = Path(cd.get("filename", "img.jpg")).suffix.lower() or ".jpg"
                    tmp = cfg["out"] / f".ztmp_{it['key']}{ext}"
                    tmp.parent.mkdir(parents=True, exist_ok=True)
                    tmp.write_bytes(zot.file(ch["key"]))
                    image_src = tmp
                    break
                except Exception as ex:  # noqa: BLE001
                    print(f"  ! could not fetch attachment for {citekey}: {ex}")
        works.append({
            "citekey": citekey, "kind": kind,
            "title": re.sub(r"\s+", " ", d.get("title", "Untitled")).strip(),
            "authors": creators,
            "year": year, "month": None,
            "venue": d.get("publicationTitle") or d.get("proceedingsTitle") or "",
            "volume": d.get("volume", ""), "pages": d.get("pages", ""),
            "doi": d.get("DOI", ""), "url": d.get("url", ""),
            "abstract": re.sub(r"\s+", " ", d.get("abstractNote", "")).strip(),
            "keywords": [t["tag"].lower() for t in d.get("tags", [])
                         if not t["tag"].startswith("_")],
            "image_src": image_src,
            "_featured": any(t["tag"] == "_featured" for t in d.get("tags", [])),
        })
    return works


# --------------------------------------------------------------------------- main

def run(source: str) -> int:
    if source == "auto":
        # Auto = the local-edit / pre-render workflow: sync from Zotero when it is
        # running, otherwise leave the committed stubs untouched (no bib regeneration,
        # so renders on CI or without Zotero never churn files). Use --source bibtex to
        # explicitly (re)bootstrap from the committed .bib files.
        if zotero_reachable():
            source = "zotero"
        else:
            print("[sync_zotero] auto: Zotero not reachable — keeping committed stubs "
                  "(use --source bibtex to regenerate from the .bib files).")
            return 0
    print(f"[sync_zotero] source = {source}")

    all_works = {}
    for kind, cfg in KINDS.items():
        works = fetch_zotero(kind) if source == "zotero" else parse_bibtex(kind)
        works = [w for w in works if w["citekey"]]
        all_works[kind] = works
        # copy the bib snapshot for the citation layer (bibtex source only)
        if source == "bibtex" and cfg["bib"].exists():
            cfg["snapshot"].parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(cfg["bib"], cfg["snapshot"])

    # featured citekeys
    featured = load_featured()
    if featured is None:
        papers_by_year = sorted(all_works.get("paper", []),
                                key=lambda w: (w["year"] or 0), reverse=True)
        write_featured_template([w["citekey"] for w in papers_by_year])
        featured = load_featured() or []
    featured_set = set(featured)

    total = 0
    for kind, cfg in KINDS.items():
        if cfg["out"].exists():
            shutil.rmtree(cfg["out"])          # idempotent: drop stale stubs
        cfg["out"].mkdir(parents=True, exist_ok=True)
        for w in all_works[kind]:
            zf = w.get("_featured", False) or (w["citekey"] in featured_set)
            write_stub(w, cfg["out"], featured=zf)
            total += 1
        print(f"  {kind:11s}: {len(all_works[kind])} works -> {cfg['out'].relative_to(ROOT)}")
    print(f"[sync_zotero] wrote {total} publication stubs; featured = {sorted(featured_set)}")
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--source", choices=["auto", "zotero", "bibtex"], default="auto")
    args = ap.parse_args()
    try:
        return run(args.source)
    except ImportError as ex:
        print(f"[sync_zotero] deps unavailable ({ex}); keeping committed stubs.", file=sys.stderr)
        return 0
    except Exception as ex:  # noqa: BLE001
        print(f"[sync_zotero] WARNING: {ex}; keeping committed stubs.", file=sys.stderr)
        return 0


if __name__ == "__main__":
    raise SystemExit(main())
