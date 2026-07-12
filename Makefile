# Cross-platform build helpers (replaces the old Windows .bat scripts).
# Override the Python interpreter if your deps live in a venv:
#   make bootstrap PY=.venv/bin/python
PY ?= python3

.PHONY: help bootstrap sync preview render clean

help:
	@echo "targets: bootstrap (regen pubs from .bib) | sync (from local Zotero) | preview | render | clean"

bootstrap:   ## (Re)generate publication stubs from the committed .bib files
	$(PY) tools/sync_zotero.py --source bibtex

sync:        ## Sync publications from the local Zotero (Zotero must be running)
	$(PY) tools/sync_zotero.py --source zotero

preview:     ## Live local preview with reload
	quarto preview

render:      ## Full static render to _site/ (clean + retry — works around Quarto's flaky move race)
	bash tools/build.sh

clean:       ## Remove build output
	rm -rf _site .quarto
