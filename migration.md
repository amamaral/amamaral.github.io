# Migration guide — amamaral.github.io modernization

> **This is the living migration guide.** We execute the numbered steps below one at a time
> (branch `redesign`, commit per step, old site stays live until Phase 6 cutover). The stack and
> design decisions are settled (see "Decisions"); only the secondary items at the bottom remain,
> and they don't block starting. Tick the checkboxes as we go.

## Context

`amamaral.github.io` is a personal academic site (physics; UFPE) that has worked for years but
is now hard to maintain and visually dated (Bootstrap 3 / 2014-era). The goal is a significant
upgrade: modernize the generator and visual language, stop vendoring third-party libraries in
the repo, drive publications from a Zotero library (including media stored *inside* Zotero
entries), add first-class Jupyter-notebook blog posts and an interactive "applets" section, and
introduce new content types (research projects, student proposals) with good discoverability —
so other researchers and students can easily find and access what's available.

### What the site is today

It is **already a static-site generator**, not hand-written HTML. A single Python script
`jinja.py` renders Jinja2 templates in `jinja-templates/` from three kinds of source and writes
the committed `.html` files to the repo root:

- **Publications** — already data-driven from BibTeX: `papers/bibtex_list.bib` (15 `@article`) and
  `conferences/bibtex_list.bib` (7 `@InProceedings`), parsed with `bibtexparser`. *The Zotero move
  is an evolution, not a rewrite.*
- **Blog** — 10 `.pmd` (Pandoc markdown + YAML front matter) → HTML via `pypandoc --mathjax`. Only
  `status: publish` is indexed. 4 Jupyter notebooks sit in `blog/` **orphaned** (no conversion
  pipeline) — so the notebook feature is effectively greenfield.
- **Teaching** — 9 courses; slides are reveal.js decks; CV, course list and personal info are
  **hardcoded Python objects** inside `jinja.py`.

### Pain points to resolve

- **Toolchain**: unpinned deps, no `requirements.txt`, no CI, Windows-only `.bat` build (18 of
  them), run manually. Reproducibility is the biggest risk.
- **Vendored libraries committed to the repo**: Bootstrap 3.1.0, jQuery 1.10.2, Font Awesome
  4.0.3, Academicons 1.6.0, and **reveal.js 3.4.1 duplicated ~8×** (one full copy per course).
- **Committed build output + cruft**: every `.html` is a generated artifact (BOM + CRLF), ~1800
  files show mode/permission churn, committed `.ipynb_checkpoints/` and LaTeX artifacts,
  `*.bak`/`*~`, `sha1_test.html`, `exc2db.json`, dead Twitter/Google-CSE/legacy-Analytics embeds.
- **Latent bugs to fix in passing** (all in `jinja.py`): doubled-slash DOI URLs
  (`http:////dx.doi.org/`, line 47/103); conference list never sorted (line 125 re-sorts `works`
  instead of `conference_papers`); `minicurso_arduino` vs on-disk `Minicurso_arduino` case mismatch
  (breaks on Linux/CI); fragile thumbnail derivation `entry['file'][1:-8]`; backslash paths in
  `blog.html`.

### Decisions (settled)

- **Stack**: **Quarto**, as a "Quarto + islands" hybrid (see evaluation below).
- **Publications display**: rich cards (as today) **plus** a simple list view.
- **Zotero**: media (graphical abstract, conference logo) is attached *inside* the Zotero entry;
  the site auto-syncs from Zotero alone; builds happen on a machine with Zotero installed locally.
- **Visual identity**: brand tokens (`_brand.yml`) + SCSS/template partials **within Quarto** — one
  toolchain, no separate design engine.
- **Blog tags**: a controlled `taxonomy.yml`; the build **fails on any tag not in the list**
  (strict, case-normalized). Drafts use native `draft: true`.
- **Languages**: pragmatic split — science in English, teaching in Portuguese — with correct
  per-section `lang` (no full duplication/switcher).

---

## Requirements → capability map

| # | Requirement | What it demands from the stack |
|---|---|---|
| 1 | Modern, maintainable generator (still GitHub Pages) | One tool, pinned deps, CI build, cross-platform |
| 2 | Stop vendoring FA / reveal.js / etc. | Libraries as managed deps / CDN / shipped-by-SSG |
| 3 | Modern visual language | Theming/design flexibility |
| 4 | Publications from Zotero **incl. media** | BibTeX/CSL citations **+** attachment (image) sync |
| 5 | Jupyter-notebook blog posts | Native `.ipynb` render + execution/freeze |
| 6 | Applets (calculators, crystal viz, circuits) | Client-side interactivity without vendoring |
| 7 | Research projects + student proposals | Typed content types + "open positions" listing |
| 8 | Discoverability | Shared tags, cross-links, full-text search, RSS |

---

## Tech-stack evaluation

✅ native/first-class · ⚠️ possible via plugin/pattern · ❌ not supported / build-it-yourself.

| Capability | **Quarto** | Jupyter Book 2 / MyST | Nikola (Py) | Astro (JS) | 11ty (JS) | Hugo Blox (Go) |
|---|:--:|:--:|:--:|:--:|:--:|:--:|
| Jupyter `.ipynb` posts | ✅ | ✅✅ | ✅ | ❌ (pre-convert) | ❌ | ⚠️ import→md |
| BibTeX/CSL citations | ✅ | ✅ | ⚠️ | ⚠️ rehype-citation | ⚠️ | ⚠️ import |
| reveal.js slides | ✅ (shipped) | ⚠️ ext | ✅ | ⚠️ embed | ❌ | ⚠️ module |
| LaTeX math | ✅ | ✅ | ✅ | ✅ katex | ⚠️ | ✅ |
| Interactive applets | ⚠️ OJS + islands | ⚠️ Thebe/Lite | ⚠️ | ✅✅ islands | ⚠️ BYO JS | ⚠️ shortcodes |
| Bespoke modern design | ⚠️ SCSS/BS5 | ⚠️ docs theme | ⚠️ | ✅✅ | ✅ | ✅ themes |
| Author-native (Pandoc/Python) | ✅✅ | ✅✅ | ✅✅ | ❌ JS/TS | ❌ JS | ❌ Go tmpl |
| Academic content types built-in | ⚠️ via listings | ❌ | ❌ | ⚠️ collections | ❌ | ✅✅ |
| GitHub Pages / Actions | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| Longevity / maintenance | ✅ Posit-backed | ⚠️ JB1→2 churn | ⚠️ small community | ⚠️ JS churn | ⚠️ | ⚠️ governance churn |

**Recommendation — Quarto, as a "Quarto + islands" hybrid.** It is the only candidate natively
strong on the four expensive-to-build-elsewhere things that dominate this content — notebooks, CSL
citations, reveal.js, math — *and* it speaks the author's idiom (it *is* Pandoc, productized;
driven by Python/CLI/config). Almost the entire `jinja.py` collapses into `_quarto.yml` + front
matter + one small Python sync script, fixing the latent bugs in passing. Quarto's two soft spots
are covered without a second framework: **design** via `_brand.yml`/SCSS/partials, **applets** via
Observable JS + pinned CDN modules (and, rarely, a Vite-bundled `<iframe>` widget). The Zotero-media
requirement reinforces the choice: the sync tool is a small Python (`pyzotero`) pre-render hook.
Reconsider **Astro** only if a design-led bespoke identity + heavy interactivity become the top
priority over scientific-content fidelity (higher migration risk).

---

## Architecture

### A. Zotero → publications pipeline (centerpiece)

**Goal:** Zotero is the single source of truth for *both* metadata and media. Edit an entry (and
attach a graphical abstract / conference logo) in Zotero; a preview/build regenerates the
publication pages, citations, and thumbnails in sync.

**Mechanism — local Zotero API + pyzotero:**
- Enable Zotero 7's local HTTP API (*Settings → Advanced → "Allow other applications on this
  computer to communicate with Zotero"*, server at `http://localhost:23119/api/`).
- `tools/sync_zotero.py` using `pyzotero` with `local=True`:
  1. Reads two curated Zotero **collections** (`Website/Papers`, `Website/Conferences`) — curation
     without deleting from the library.
  2. Per item: writes/refreshes `publications/references.bib` (+ CSL-JSON) for citations, and
     generates `publications/papers/{citekey}/index.qmd` with typed front matter (title, authors,
     venue, year, doi, abstract, `categories` from Zotero tags, `featured`, `image`).
  3. **Media**: `zot.children(itemKey)` → filter attachments by `contentType`
     (`image/png|jpeg|webp`) and/or a naming/tag convention (attachment titled `graphical-abstract`
     or `logo`); resolve via the local API `/file` endpoint (302 → local `file://` path) and copy
     into `publications/papers/{citekey}/`.
  4. **Featured papers**: a Zotero tag (`_featured`) → `featured: true` (replaces the accidental
     top-4-by-year).
- **Sync ergonomics**: register as a Quarto `pre-render` hook that *probes* `localhost:23119` —
  refresh if reachable (local build), else use the committed snapshot (CI / Zotero closed). Local
  `quarto preview` = live sync; CI = deterministic render. A `make sync` gives an explicit refresh.
- Outputs are **committed files** → `git diff` shows exactly what will go public.

**Fallback (Plan B)** if the local API is insufficient: Better BibTeX auto-export writes
`references.bib` on every Zotero change (stable citekeys); the script reads its `file` paths for images.

**Rendering** — a Quarto listing over `publications/papers/*/index.qmd`, in **two views**: a **card**
listing (thumbnail, collapsible abstract, DOI button, tag chips, search) and a **simple list**. CSL
builds correct DOI URLs, sorts by a real date field, keys thumbnails by citekey. Default style: a
numbered physics style (APS/Physical Review), easily swapped. Stable citekeys let blog/project pages
cite the author's own papers (`[@Galindo2023]`).

Refs: <https://www.zotero.org/support/dev/web_api/v3/local_api> · <https://pyzotero.readthedocs.io/>.

### B. Blog + Jupyter notebooks

The current pain — hand-maintained tag index and a custom `status: publish` gate — becomes automatic.

- **Coexistence**: `blog/posts/{slug}/index.qmd` (markdown) and `index.ipynb` (notebook) live in
  **one listing**, styled identically, with categories + RSS. Rescues the 4 orphaned notebooks.
- **Drafts**: native `draft: true` — stays in the repo, previews locally, excluded from listings,
  search, and published output. Orphaned-because-draft notebooks just carry `draft: true`.
- **Tag governance**: a **single controlled vocabulary** in `taxonomy.yml` (shared across blog +
  publications + projects), plus a **pre-render validator** that normalizes case and **fails the
  build on any tag not in the list**. Optional VS Code YAML schema for autocomplete.
- **No hand-maintained index**: Quarto auto-generates tag cloud, per-tag pages, filters, RSS from
  front matter (deletes the current `tags_handler`).
- **Execution/freeze**: `freeze: auto` in `blog/_metadata.yml` — execute locally, outputs in
  `_freeze/` (committed), **CI renders frozen outputs without re-executing**. Hardware/lab notebooks:
  `execute: enabled: false`.
- **Migrate** the 6 published `.pmd` → `.qmd` (`short→description`, `tags→categories`,
  `DD/MM/YYYY→ISO`; fix backslash/double-slash paths); drafts → `draft: true`; drop the parallel
  `compila_pandoc.bat` path.

### C. Applets (no vendoring)

**Organization — deliberately simple:** one flat `applets/` folder, one `.qmd` per applet (subfolder
only when it needs its own assets); one **auto-generated gallery** (`applets/index.qmd` listing) that
builds cards from front matter (title, thumbnail, one-line description, category); **grouped by
category** (*Circuits, Optics, Crystallography, Signal processing*) via the shared taxonomy. Adding an
applet = create one `.qmd`; it appears automatically — no registry, no build config.

Each widget uses one of three tiers:
1. **OJS `{ojs}` cells** (default for calculators) — reactive `viewof` inputs + Plot + math, no build.
2. **Pinned CDN/ESM modules** (viz) — **3Dmol.js**/**NGL** for crystals, Plotly for plots; version
   pinned + SRI. No vendoring.
3. **Bundled SPA via `<iframe>`** (rare) — Vite under `applets/{name}/app/`, output not committed.

### D. Research projects + student proposals + discoverability

- **Project** `research/projects/{slug}/index.qmd`: `title, summary,
  status(active|completed|planned), start/end, image, categories[], funding, collaborators[],
  related-pubs:[citekeys], related-posts:[slugs]`.
- **Proposal** `research/proposals/{slug}/index.qmd`: `title, level(IC|MSc|PhD|postdoc),
  status(open|filled), prerequisites, description, contact, categories[], related-project,
  related-pubs[]`. A listing filtered to `status: open` = an **"Open positions" board**.
- **Discoverability**: ONE shared tag vocabulary (`categories`) across all content types; "Related"
  blocks from `related-*` keys; Quarto full-text **search**; `sitemap.xml` + blog RSS. Navbar:
  **Research (Projects · Proposals) · Publications · Teaching · Blog · Applets · About**.

### E. Teaching + un-vendoring

- `teaching/index.qmd` listing replaces the hardcoded `coursePages`; each `main.md → index.qmd`;
  decks → `format: revealjs` (Quarto ships reveal.js). **Delete all 8 vendored reveal copies.**
  Rename `Minicurso_arduino` → canonical lowercase slug. Archive stale courses rather than porting.
- **Delete** `font-awesome/`, `academicons/`, jQuery, Bootstrap 3, `modern-business.*`; icons via
  pinned `quarto-ext/fontawesome` + academicons extensions in `_extensions/`.

### F. Build, deploy, hygiene

- **Deploy**: GitHub Pages **Source → GitHub Actions**. `main` holds **source only**; `_site/`
  gitignored; CI renders + deploys (`setup-quarto` pinned → optional Python → `quarto render` →
  `upload-pages-artifact` → `deploy-pages`). With `_freeze/` committed, CI runs no notebooks.
- **Dependency manifests**: `_quarto.yml`; pinned Quarto version in the workflow; `requirements.txt`
  (`pyzotero` + any exec deps); scoped `package.json` only if a Tier-3 applet.
- **Kill BOM/CRLF/mode-churn/`.bat`**: `.gitattributes` (`* text=auto eol=lf`) + one
  `git add --renormalize .`; `.editorconfig` (utf-8, lf, no BOM); `git config core.fileMode false`;
  replace the 18 `.bat` files with `quarto`/`Makefile`; `.gitignore` `_site/ .quarto/ *_files/
  .ipynb_checkpoints/` + LaTeX artifacts; **commit `_freeze/`**; purge committed checkpoints,
  `*.bak`, `*~`, LaTeX artifacts.
- **Local dev**: `quarto preview` (cross-platform live reload) replaces `localhost.bat`.
- **Analytics**: drop legacy GA / Twitter widgets / Google CSE; optionally a privacy-friendly tool.

### G. Visual identity & theming

All **within the single Quarto toolchain**:
- **`_brand.yml`** — declarative design tokens (palette, typography, fonts, logo). Fast path to a
  coherent modern identity.
- **`+ styles.scss` + template partials** — Bootstrap-5 SCSS variables and page-markup overrides
  (custom title block, nav, cards) for a genuinely bespoke look. Optionally seed from a community
  Quarto theme extension.
- **Not recommended**: bolting a separate templating engine onto Quarto just for chrome (reintroduces
  the two-toolchain burden). A design-led bespoke identity would instead argue for Astro as the
  *whole* stack.

### i18n

Pragmatic domain split: publications/research/blog in English, teaching in Portuguese, with `lang: pt`
via `teaching/_metadata.yml` and `lang: en` elsewhere for correct hyphenation/dates/SEO/search.

### Email obfuscation (contact) — options to choose from

Public email addresses get harvested for spam. On a static GitHub Pages site the practical options:

1. **JS-assembled `mailto` from an encrypted blob (current, recommended).** The address never
   appears — not as a contiguous string, not as split `user`/`domain` parts (adjacent parts are
   trivially rejoined), and not in `_variables.yml`. It is XOR-masked with a multi-byte key and
   base64-wrapped; only that opaque blob ships, inside `assets/email-obf.html` (`include-after-body`).
   The browser reverses the mask at load and builds the `mailto:` link; opt-in elements carry an
   empty `.email-link` span whose only fallback text is "enable JavaScript to view". This defeats the
   realistic harvester set — regex for `@`/domain finds nothing, base64-decoding the blob yields
   bytes not text, single-byte-XOR brute force fails against the multi-byte key — with no third party
   and graceful JS-off degradation. Because the address lives in *no* committed file as readable
   text, intermediate commits can't reintroduce it into git history (which was scrubbed). *Implemented
   on the About page; the navbar exposes no `mailto:`. An earlier split-part `data-user`/`data-domain`
   span was rejected as too easily reassembled.*
2. **HTML entity encoding** (`&#…;`) — one line, but modern harvesters decode entities. Weak.
3. **Reverse-with-CSS trick** — hacky; hurts screen readers and copy/paste.
4. **Contact form** (Formspree / Web3Forms / Formspark) — zero address exposure and a nicer UX, but
   adds a third-party dependency + a network POST. Good upgrade if you'd rather show a form than an
   address.
5. **Cloudflare email obfuscation** — not available on GitHub Pages.

Recommendation: keep **#1** as default; consider **#4** if you prefer a form over a visible address.

---

## Target repository layout (`main` = source only)

```
amamaral.github.io/
├─ _quarto.yml              site config: navbar, theme, output-dir: _site, lang
├─ _brand.yml / styles.scss modern theme layer over a Bootstrap-5 base
├─ _variables.yml           contact + social links (data, not Python objects)
├─ index.qmd  about.qmd  useful.qmd  404.qmd
├─ tools/sync_zotero.py     pyzotero local-API sync (metadata + media)  ← pre-render hook
├─ publications/
│   ├─ references.bib / references.json   ← generated from Zotero
│   ├─ csl/physics.csl                    citation style
│   ├─ index.qmd  (cards)   list.qmd  (simple list)   conferences.qmd
│   └─ papers/{citekey}/index.qmd (+ image)   ← generated stubs + thumbnails
├─ research/
│   ├─ projects/{slug}/index.qmd
│   └─ proposals/{slug}/index.qmd          status:open → "Open positions"
├─ blog/
│   ├─ index.qmd   _metadata.yml (freeze: auto)
│   └─ posts/{slug}/index.{qmd|ipynb}      markdown + notebook posts coexist
├─ teaching/
│   ├─ index.qmd   {course}/index.qmd   {course}/slides/*.qmd (format: revealjs)
├─ applets/
│   ├─ index.qmd   {name}.qmd            OJS / pinned-CDN widgets
├─ assets/ img/
├─ _extensions/            pinned fontawesome / academicons extensions
├─ .github/workflows/publish.yml
├─ requirements.txt  .gitattributes  .editorconfig  .gitignore
```

---

## Step-by-step migration

Each phase is independently valuable — we can stop or pause after any. Work on branch `redesign`;
commit at the end of each step; keep the old site live until Phase 6. Each step lists **actions**
(files touched) and **Verify** (done-when).

### Phase 0 — Repo hygiene & scaffold  *(no visual change; done)*  ✅
- [x] **0.1** Created branch `redesign`.
- [x] **0.2** Added `.gitattributes` (`* text=auto eol=lf` + binary markers) and `.editorconfig`;
  ran `git add --renormalize .` (18 EOL-only files); `git config core.fileMode false`
  (dropped 1757 mode-churn entries). *Also fixed a Windows case-folding bug: `core.ignorecase`
  was defaulting true, so the index carried 56 files under both `Minicurso_arduino/` and phantom
  `minicurso_arduino/`; set `core.ignorecase=false` and dropped the phantom lowercase set (uppercase
  copies retained). BOM stripping deferred — new files are BOM-free; surviving legacy files get
  rewritten/deleted in later phases.*
- [x] **0.3** Extended `.gitignore` for Quarto (`/_site/`, `/.quarto/`, `.ipynb_checkpoints/`; kept
  `_freeze/` tracked). Removed cruft: both `.ipynb_checkpoints/` dirs, `blog/Untitled.ipynb`,
  `blog/teste.html`, `blog/template_full.html`, `sha1_test.html`, `exc2db.json`,
  `papers/bibtex_list.bib.bak`, `jinja-templates/about_template.html~`. *Kept `js/sha1.js` +
  `js/listVerify.js` — still referenced by legacy course pages; removed in Phase 4.*
- [x] **0.4** Quarto 1.6.42 present. Added `_quarto.yml` (website, `output-dir: _site`, `render`
  scoped to new sources during migration), placeholder `index.qmd` (supersedes the generated
  `index.html`, removed), `requirements.txt` (`pyzotero`).
- [x] **Verify**: full `quarto render` → `_site/index.html`, exit 0, 20 files, no legacy tree swept;
  `git status` clean; mode churn gone.
  Commits: `8f0b80f` hygiene, `cfae83c` cruft, `05b8227` scaffold.

### Phase 1 — Theme shell + static pages  *(done)*  ✅
- [x] **1.1** Design tokens in `brand.scss` (Optics **teal → indigo**, Inter) layered on
  `cosmo` (light) / `darkly` (dark) with a theme toggle. *(Used `brand.scss` rather than
  `_brand.yml` — the SCSS-defaults path is the reliable token layer in Quarto 1.6.42.)*
  `assets/ama-monogram.svg` = logo + favicon. Navbar links only **built** pages for now
  (Home · About · Useful) and grows each phase; social tools = email · Scholar · ORCID; footer added.
- [x] **1.2** Ported `index.qmd` (hero + research-interest tiles), `about.qmd` (contact, degrees,
  interests — from the hardcoded `CV_personal_info`/`CV_entry` objects), `useful.qmd`, `404.qmd`.
  Contact/social moved to `_variables.yml`. *Layout containers use raw HTML to sidestep Pandoc
  fenced-div nesting.*
- [x] **1.3** Legacy GA / Twitter / Google-CSE not carried over (they lived only in the old
  templates; the new pages start clean).
- [x] **Verify**: all pages render with the theme (0 warnings); navbar/logo/social tools, dark-mode
  toggle, SVG favicon, custom 404, and internal links verified. Commit `bc9af12`.
  *Note: legacy `about.html`/`useful.html`/`404.html` were superseded by the `.qmd` equivalents.*
- [x] **1.5 (review pass)** Dark-mode contrast layer (`brand-dark.scss`) + navbar-height fix
  (cosmo/darkly padding); publications cards show full graphical abstracts + abstract embedded on
  each paper page; year-only dates; categories curated 31→6; About social links as **academicons**
  glyphs (each contact = a markdown link `[glyph Name](url)`; academicons pinned to the working
  `gh/jpswalsh/academicons@1.9.4` CDN — the `npm@1.9.4` path 404s); animated optics **"aurora"**
  hero (two-layer, reduced-motion safe). **Email fully scrubbed**: removed from the working tree
  *and from all git history* (git-filter-repo, branch was local-only); now stored only as an
  XOR-masked base64 blob assembled in the browser (see the obfuscation section above — the earlier
  split user/domain span was rejected). Commits `d064c59`, `adafe0b`.

### Phase 2 — Publications from Zotero  *(tooling + UI done; live-Zotero setup pending)*  ◐
- [ ] **2.1 (YOU)** In Zotero: enable the local API (*Settings ▸ Advanced ▸ "Allow other
  applications…"*); create collections **`Website/Papers`** + **`Website/Conferences`**; tag
  featured items **`_featured`**; attach an image (graphical abstract / conference logo) to each
  entry. Then run `make sync` (or `python tools/sync_zotero.py --source zotero`).
  *Note: live-mode citekeys are derived (surname+year); adopt Better BibTeX later for stable keys.*
- [x] **2.2** `tools/sync_zotero.py` — dual-source (Zotero local API via pyzotero **or** BibTeX).
  Generates `publications/{papers,conferences}/{citekey}/index.qmd` + copied thumbnails +
  `references.bib`/`conferences.bib` snapshots. Live mode pulls image attachments and reads the
  `_featured` tag.
- [x] **2.3** Wired as a Quarto `pre-render` hook (auto: syncs from Zotero when running, else a
  churn-free no-op keeping committed stubs). *Shared `taxonomy.yml` + strict tag validator now done in
  Phase 3 (§3.0); the publication research-area categories are part of that vocabulary. CSL style
  pending live citations.*
- [x] **2.4** Card grid (`publications/index.qmd`) + table list (`list.qmd`) + `conferences.qmd`,
  category filters; homepage **Featured** section via `publications/featured.yml` (top-4 default).
- [x] **Verify (bootstrap)**: render exit 0; 15 journal + 7 conference cards with thumbnails; list
  view; featured=4; **0 doubled-slash DOI bugs**; conferences date-sorted. Commit `9ecb075`.
  Live-Zotero verify (2.1) happens once the collections exist.

### Phase 3 — Blog + notebooks  ✓
- [x] **3.0** Shared controlled vocabulary `taxonomy.yml` (16 canonical lowercase tags + aliases,
  spanning publications + blog) and `tools/validate_taxonomy.py` — a strict pre-render hook that
  scans every `categories:` in blog/publications/research front matter (`.qmd` **and** `.ipynb`
  raw-cell), case-normalises, and **fails the build** on any tag not in the vocabulary (verified: a
  bogus tag exits 1 with a per-file report; degrades to a warn-skip if PyYAML/taxonomy.yml absent).
- [x] **3.1** `blog/_metadata.yml` (`freeze: auto`, toc, code-copy, wrap) + `blog/index.qmd` default
  listing (date · reading-time · categories filter · sort/filter UI · **RSS** `index.xml`). Added
  **Blog** to the navbar and `site-url` for RSS/sitemap.
- [x] **3.2** Converted the 6 published + 3 draft `.pmd` → `blog/posts/{slug}/index.qmd`
  (`short→description`, `tags→categories` lowercased & validated, `DD/MM/YYYY→ISO`, `status→draft`,
  `language→lang`; Windows `assets\…` image links → root-relative `/blog/assets/…` while leaving
  `savefig('assets\…')` code samples untouched; `aliases:` back to each old `.html`). Rescued the 3
  orphaned notebooks → `index.ipynb` with raw-cell front matter (`execute: enabled: false`, renders
  saved outputs — the benchmark one published, the 2 empty stubs `draft: true`). Shared figures kept
  in `blog/assets/` and copied via `project: resources`. Deleted all legacy `blog/*.pmd`, generated
  `blog/*.html`, moved `.ipynb`, `template_full.pmd`, and the `compila_*` build scripts.
- [x] **Verify**: render exit 0 (42 docs); listing shows exactly the 7 published posts, 5 drafts
  rendered-but-unlisted; notebook renders saved outputs + highlighted code + copy button + TOC with
  **no kernel run**; a figure post shows `$…$` math + `/blog/assets` images; RSS + alias redirect
  stubs generated. Screenshot-verified light **and** dark.

### Phase 4 — Teaching + slides + un-vendor  ✓ (teaching)
*Reality check that reshaped this phase: the 15 slide decks have **no source** (0 `.ipynb`/`.md`,
only pre-built reveal.js HTML), so "port decks to `format: revealjs`" was infeasible — the decks are
**archived** instead. Decisions (asked): archive decks + point reveal at a CDN; feature the 4 current
courses, archive the rest.*
- [x] **4.1** `teaching/index.qmd` hub (two Quarto listings: **featured** grid of the 4 current
  courses + **"Ofertas anteriores"** list of 5 past offerings) replaces the hardcoded `coursePages`.
  All 9 `main.md → <slug>/index.qmd` (front matter, `lang: pt`, leading-title dedupe); every course
  folder renamed to a clean slug (`Minicurso_arduino → minicurso-arduino`, fixing the case bug).
  Internal links rewritten: own-folder→sibling, cross-course→`../slug/`, old blog URLs→canonical
  posts. `teaching/_metadata.yml` sets `lang: pt`. Dropped `course_template` + Fisica_1 dev-cruft
  decks. Added **Teaching** to the navbar.
- [x] **4.2** Decks archived as static HTML (copied via `resources` globs — HTML + images/pdf/fonts,
  **not** the `.qmd` sources). **reveal.js is no longer vendored at all**: all 8 identical 3.4.1
  copies deleted and every deck repointed to the pinned CDN
  `cdn.jsdelivr.net/gh/hakimel/reveal.js@3.4.1` (all 12 referenced paths verified 200). The
  self-contained (non-reveal) minicurso decks just render as-is. *teaching/ 80 MB → 54 MB.*
- [ ] **4.3 (deferred to Phase 6)** Root vendored libs — `font-awesome/`, `js/jquery*`,
  `css/bootstrap*` + `modern-business.*`, glyphicons `fonts/` — are still referenced **only** by the
  legacy top-level HTML that stays live until cutover, so they're deleted in Phase 6 with that HTML.
  `academicons` already comes from a pinned CDN (no longer vendored in the new site).
- [x] **Verify**: render exit 0; hub shows featured grid + past list; a course page renders (PT,
  TOC, material links); a **reveal deck loads 3.4.1 from the CDN** (nav + slide counter) and the
  minicurso deck renders; no `.qmd`/reveal leaks into `_site`; grep finds **0** `reveal.js` dirs in
  the repo. Screenshot-verified.

### Phase 5 — New content types + applets  ◐ (mockup)
*Scaffolded as a **mockup** at the user's request — structure + sample content to be
redesigned/filled later. Nav gained **Research** and **Applets**.*
- [x] **5.1** `research/` (lang: en): `index.qmd` with a **projects** grid listing +
  an **open-positions** listing filtered with `include: {status: open}`. Seeded 2 sample projects
  (`projects/<slug>/index.qmd`: title, description, date, categories, status) and 3 proposals
  (`proposals/<slug>/index.qmd`: + `level`, `status`) — 2 open, 1 `filled` (correctly excluded from
  the board, proving the filter). All clearly marked placeholder.
- [x] **5.2** `applets/` (lang: en): `index.qmd` grid gallery + **2 working OJS calculators**
  (`rc-filter-cutoff.qmd`, `gaussian-beam.qmd`) using Quarto's bundled Observable JS + Plot + d3 —
  reactive sliders, live values, and a plot. **Nothing vendored** (OJS runtime ships with Quarto).
  *3Dmol/NGL crystal viewer deferred to the later redesign.*
- [x] **5.2b (Tier-3 applet — bundled React SPA via iframe)** Integrated a user-provided React+Canvas
  applet (`minimos-locais-oscilador`, least-squares local minima). Because it needs Tailwind and a
  wide full-page layout, it's **isolated in an `<iframe>`**: a scoped npm project
  (`applets/minimos-locais-oscilador/`) builds the JSX with esbuild + Tailwind CLI into committed
  `dist/` (React bundled — no runtime CDN); `minimos-locais-oscilador.qmd` (`page-layout: full`)
  embeds it and auto-sizes the frame via `postMessage`. `resources` copies only the iframe entry +
  `dist/` (single-level globs so `node_modules` never leaks); `node_modules` is gitignored.
- [ ] **5.3 (later, in redesign)** Cross-links (`related-pubs`/`related-posts`); confirm the shared
  taxonomy surfaces papers + projects + posts together. Site search + sitemap already on.
- [x] **Verify**: render exit 0 (40 files pass the tag validator — after fixing a validator bug where
  a listing's `categories: false` was mis-read as page tags); open-positions board lists only the 2
  open proposals; the RC applet computes f_c and plots the Bode magnitude with the −3 dB / cutoff
  markers. Screenshot-verified (light). *Dark-mode polish for the OJS plots is a redesign to-do.*

### Phase 6 — Cutover + redirects  ◐ (prep done on `redesign`; live cutover pending user)
- [x] **6.1** Legacy-URL redirects via `aliases:` — section pages (`/science_papers.html` →
  publications, `/conference_papers.html` → conferences, `/blog.html`, `/teaching.html`) and all 9
  old per-course URLs (`/teaching/<OldFolder>.html` → new slug). Blog post `.html` aliases were added
  in Phase 3. Custom `404.qmd` kept. Also: `tools/postrender.py` strips the internal `migration.md`
  from the published `_site` (it stays in the repo).
- [x] **4.3 / cleanup (done here)** Deleted the root vendored libs — `font-awesome/`, `academicons/`,
  `js/` (jQuery, bootstrap3), `css/` (bootstrap3 + modern-business), `fonts/` (glyphicons) — plus the
  legacy top-level HTML (`blog.html`, `science_papers.html`, `conference_papers.html`, `teaching.html`,
  `under_construction.html`), the old generator (`jinja.py`, `jinja-templates/`), and every `.bat`.
  Verified first that the built `_site` has **zero** references to any of them.
- [x] **6.2 (workflow authored)** `.github/workflows/publish.yml`: checkout → pinned `setup-quarto
  1.6.42` → `setup-python` + `pip install -r requirements.txt` (adds `jupyter` for the .ipynb posts) →
  `bash tools/build.sh` (retry + tag-validator) → `upload-pages-artifact` → `deploy-pages`.
  **Still needed (user, in GitHub):** Settings → Pages → Source = **GitHub Actions**.
- [ ] **6.3 (user go-ahead)** Merge `redesign` → `master`. Not done autonomously — it replaces the live
  site. See the cutover checklist handed to the user.
- [ ] **Verify (post-cutover)**: CI deploys from Actions; old URLs alias to new paths; live site
  matches preview.

**Drop:** Bootstrap3/jQuery/modern-business, vendored `font-awesome`/`academicons`, all reveal
copies, `sha1_test.html`, `exc2db.json`, `under_construction.html`, `teste.html`, `template_full.*`,
`Untitled.*`, the `.bat` files, dead widgets, the parallel `compila_pandoc` path.
**Preserve/migrate:** the 15+7 pubs (via Zotero), 6 posts + 4 notebooks, course `main.md` +
relevant decks, CV data, thumbnails/images.

---

## Decisions still open (secondary — settle during execution)

1. **Final stack confirmation** — Quarto (recommended; every choice so far points here). Astro only
   if a design-led bespoke identity later becomes a hard requirement.
2. **Citation style** — APS/Physical Review numbered (proposed) vs IEEE/Nature/other.
3. **Featured-paper mechanism** — Zotero tag `_featured` (proposed) vs a Zotero saved search vs a
   curated `featured.yml`.
4. **Proposals interaction** — listing + email (proposed) vs a contact/application form.
5. **Analytics** — none vs a privacy-friendly tool (Plausible/GoatCounter).
6. **Course scope** — which of the 9 courses to actively port vs archive as-is.

---

## Verification (per phase)

- **Local build**: `quarto preview` renders the whole site cross-platform; no `.bat`, no committed HTML.
- **Zotero sync**: `tools/sync_zotero.py` against the local API regenerates a stub, copies the
  thumbnail, updates `references.bib`; the pre-render hook **skips** cleanly when Zotero is closed.
- **Publications**: card + list views render; DOI single-slash; conferences date-sorted; `_featured`
  on the homepage.
- **Notebook post**: `.ipynb` renders with frozen outputs, code-fold, figures, math; CI render runs
  with **no** notebook execution.
- **Applets**: an OJS calculator responds; a 3Dmol/NGL viewer loads from a pinned CDN with SRI.
- **Discoverability**: a shared tag surfaces mixed content; site search works; open-positions lists
  filter correctly; RSS + sitemap generate.
- **Cutover**: old URLs alias to new paths; custom 404 works; CI deploys from Actions with a pinned
  Quarto version.
- **Quality gate**: link-check built `_site/`; mobile/Lighthouse pass on home, a paper card, a
  notebook post, and an applet.
