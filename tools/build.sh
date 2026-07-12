#!/usr/bin/env bash
# Reliable full render. Quarto's parallel project render has an intermittent safeMoveSync
# race (rename of a rendered index.html into _site/) that also leaves stray *.html in the
# source tree, which then makes the next render fail too. So: clean strays + caches, render,
# and retry a couple of times if the race bites.
set -u
attempts="${1:-3}"
for i in $(seq 1 "$attempts"); do
  find publications -name '*.html' -delete 2>/dev/null || true
  rm -rf _site .quarto
  if quarto render; then
    echo "build: render succeeded (attempt $i/$attempts)"
    exit 0
  fi
  echo "build: render attempt $i/$attempts failed; retrying…" >&2
done
echo "build: render failed after $attempts attempts" >&2
exit 1
