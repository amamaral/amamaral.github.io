#!/usr/bin/env python3
"""Validate every `categories:` tag against the controlled vocabulary in taxonomy.yml.

Runs as a Quarto pre-render hook. Strict by default: any tag that is neither a canonical
tag nor a known alias fails the build (exit 1) with a clear, per-file report. Case is
normalised, so "Python" and "python" are the same tag.

Dependency-free on purpose: Quarto may run pre-render hooks under a project venv that lacks
PyYAML, so this parses the (simple, known) front-matter shapes itself instead of importing
yaml — the validation then always runs, on any interpreter. Safe as a hook: if taxonomy.yml
is missing it warns and skips (exit 0) rather than blocking a render.
"""
from __future__ import annotations

import glob
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# Front matter of files in these globs is scanned for `categories:`.
SCAN_GLOBS = [
    "blog/posts/**/index.qmd",
    "blog/posts/**/index.ipynb",
    "publications/papers/*/index.qmd",
    "publications/conferences/*/index.qmd",
    "research/**/index.qmd",
]


def _strip(token: str) -> str:
    """Trim whitespace, a trailing '# comment', and surrounding quotes from a scalar."""
    token = re.sub(r"\s+#.*$", "", token).strip()
    if len(token) >= 2 and token[0] in "\"'" and token[-1] == token[0]:
        token = token[1:-1]
    return token.strip()


def load_vocab():
    path = os.path.join(ROOT, "taxonomy.yml")
    if not os.path.exists(path):
        print("validate_taxonomy: taxonomy.yml not found — skipping.", file=sys.stderr)
        return None, None
    canon, aliases, mode = {}, {}, None
    for raw in open(path, encoding="utf-8"):
        line = raw.rstrip("\n")
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        stripped = line.strip()
        if re.match(r"^tags\s*:", stripped):
            mode = "tags"; continue
        if re.match(r"^aliases\s*:", stripped):
            mode = "aliases"; continue
        # a new top-level (unindented) key ends the current block
        if not line[0].isspace() and ":" in stripped and not stripped.startswith("-"):
            mode = None
        if mode == "tags" and stripped.startswith("-"):
            val = _strip(stripped[1:])
            if val:
                canon[val.lower()] = val
        elif mode == "aliases" and ":" in stripped and not stripped.startswith("-"):
            k, v = stripped.split(":", 1)
            aliases[_strip(k).lower()] = _strip(v).lower()
    return canon, aliases


def front_matter(path):
    """Return the raw YAML front-matter text of a .qmd or .ipynb, or ''."""
    text = open(path, encoding="utf-8").read()
    if path.endswith(".ipynb"):
        try:
            nb = json.loads(text)
        except Exception:
            return ""
        for cell in nb.get("cells", []):
            src = "".join(cell.get("source", []))
            if src.lstrip().startswith("---"):
                m = re.match(r"^\s*---\s*\n(.*?)\n---", src, re.S)
                if m:
                    return m.group(1)
        return ""
    m = re.match(r"^﻿?---\s*\n(.*?)\n---", text, re.S)
    return m.group(1) if m else ""


def categories_of(fm_text):
    """Extract categories from front matter: inline [a, b], block '- a', or scalar."""
    lines = fm_text.splitlines()
    for i, line in enumerate(lines):
        # Only a TOP-LEVEL (column 0) `categories:` is the page's tags. An indented one is a
        # nested key (e.g. a listing's `categories: false`) and must be ignored.
        m = re.match(r"^categories\s*:\s*(.*)$", line)
        if not m:
            continue
        rest = m.group(1).strip()
        if rest.startswith("["):
            inner = rest[1:rest.rfind("]")] if "]" in rest else rest[1:]
            return [t for t in (_strip(x) for x in inner.split(",")) if t]
        if rest and not rest.startswith("#"):
            return [_strip(rest)]  # scalar
        # block list on following indented '-' lines
        out = []
        for nxt in lines[i + 1:]:
            if re.match(r"^\s*-\s+", nxt):
                out.append(_strip(nxt.strip()[1:]))
            elif nxt.strip() == "" or nxt.lstrip().startswith("#"):
                continue
            else:
                break
        return [t for t in out if t]
    return []


def suggest(tag, canon):
    t = tag.lower()
    for key, disp in canon.items():
        if key.startswith(t[:4]) or t in key or key in t:
            return disp
    return None


def main():
    canon, aliases = load_vocab()
    if canon is None:
        return 0

    violations, scanned = [], 0
    for pat in SCAN_GLOBS:
        for path in glob.glob(os.path.join(ROOT, pat), recursive=True):
            scanned += 1
            rel = os.path.relpath(path, ROOT)
            for tag in categories_of(front_matter(path)):
                key = tag.lower()
                if key in canon or key in aliases:
                    continue
                violations.append((rel, tag, suggest(tag, canon)))

    if violations:
        print("\n✗ taxonomy validation failed — unknown tag(s) not in taxonomy.yml:\n", file=sys.stderr)
        for rel, tag, hint in violations:
            extra = f"  (did you mean '{hint}'?)" if hint else ""
            print(f"    {rel}: '{tag}'{extra}", file=sys.stderr)
        print("\n  Fix the tag, or add it to taxonomy.yml (tags: or aliases:).\n", file=sys.stderr)
        return 1

    print(f"validate_taxonomy: OK — {scanned} file(s), all tags in the controlled vocabulary.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
