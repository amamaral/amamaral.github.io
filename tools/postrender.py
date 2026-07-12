#!/usr/bin/env python3
"""Post-render: strip internal-only files from the rendered site.

Quarto copies loose root-level Markdown into the output even when it is not in the render
list, so the internal planning doc would otherwise be published. It stays in the repo; we
just remove it from `_site`. Runs in both the local build and CI (Quarto post-render hook).
"""
import os

OUT = os.environ.get("QUARTO_PROJECT_OUTPUT_DIR", "_site")
INTERNAL = ["migration.md"]

for name in INTERNAL:
    path = os.path.join(OUT, name)
    if os.path.exists(path):
        os.remove(path)
        print(f"postrender: removed internal file {name} from {OUT}")
