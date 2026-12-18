# 042: Knowledge Base content cleaning

Everything added to the Knowledge Base is cleaned before it is stored, split into parts and embedded. Search and
answers then see only the real content, not the layout around it.

## Why

What was stored before this change included:

- **PDF uploads:**
  - One report was extracted one word per line ("The\n \nconcern\n \nis…").
  - Every page kept its running header and footer, such as "Midnight Network | Institutional Guide" and
    "Midnight Foundation | midnight.network | October 2026 Page 11".
  - Lines were broken by the page layout, words were split by end-of-line hyphens ("mea-\nsure"), and ligature
    characters ("ﬁle") broke keyword search.
- **Scraped web pages:**
  - The GitHub page was mostly site chrome: "Skip to content", "Reload to refresh your session", and every file
    name listed twice. The README itself was missing.
  - Documentation pages kept their keyboard-help dialogs, "Copy page" and "On this page" lines, cookie banners
    and menus.
- **FAQs and Tech Notes:** these could keep pasted images, invisible characters and runs of blank lines.

These lines become their own parts, match unrelated searches, and push real answers out of the context the
model receives.

## What each path does

All the cleaning code is in `backend/kb_clean.py`. Every path returns a `cleaning` object: a summary,
`chars_before`, `chars_after`, and `extractor` for web pages. The Knowledge Base page shows the summary under
the success message, for example "Cleaned: removed 12 page headers/footers; 3 page numbers; 96 broken lines
joined."

| Path | Cleaning |
| --- | --- |
| **FAQ / Tech Note** (`POST /knowledge/sources/faq`), and editing any entry's content (`PUT /knowledge/sources/{id}`) | Conservative (`clean_manual`). The author's line breaks, lists, indentation and code are kept. Removed: embedded images (Markdown `![..](..)`, `<img>`/`<svg>`/`<figure>` tags, base64 `data:` URIs, "[image]" placeholder lines), invisible characters (zero-width, BOM, soft hyphen, NUL and other control characters), odd spaces, trailing spaces and runs of blank lines. Content that is empty after cleaning is refused (400). |
| **.txt upload** | As above, plus stand-alone page-number lines ("12", "Page 3 of 9", "- 4 -"). |
| **PDF upload** | Text is read page by page with **pypdf**, which replaces PyPDF2 (unmaintained since 2022). Then, per page (`clean_pdf_pages`): running headers and footers are removed, meaning up to 3 short lines (or 25 words on one-word-per-line pages) at the top or bottom that repeat on at least 40% of pages, and at least 3 pages, with numbers ignored. Documents with fewer than 3 pages keep them. Page numbers in a page's first or last two lines, contents dot leaders ("Introduction ....... 3" keeps "Introduction") and symbol-only lines ("\|", "•", "* * *") are removed. Then, across the document: pages extracted one word per line are rebuilt into sentences; end-of-line hyphens are rejoined ("mea-\nsure" → "measure"), but a hyphen the document uses elsewhere is kept ("high-throughput"); lines wrapped by the layout are joined, while headings, list items and sentence ends are kept; ligatures are expanded. A page is never emptied by header/footer removal. Pictures in a PDF never become text. A PDF with no text at all (a scan) is refused, with a message saying why. |
| **Web scraper** (`POST /knowledge/sources/url`) | HTML only (`clean_html`). The page's main content is used: the largest `<article>`, else `<main>`/`role=main`. Inside it, these are removed: scripts, styles, navigation, footers, asides, forms, buttons, dialogs, iframes, and every image, svg, video and audio element; elements with a navigation, banner, contentinfo, search, dialog or menu role, or hidden ones; elements whose id or class marks them as a cookie or consent banner, newsletter, share or social bar, breadcrumbs, sidebar, table of contents, skip link, modal, popup, ad, pagination, "edit this page", feedback or site header/footer. An element containing a heading is never removed by name, so an article's title survives. A page header goes, but an article's own `<header>` that holds its title stays. If no main content is marked, or it has under 200 characters, **trafilatura** extracts the main text; failing that, the whole page minus the elements above is used. The text keeps its structure as plain Markdown-style lines: `#` headings, `-`/`1.` list items (lists of links are content, e.g. "Preview Testnet / Mainnet"), table rows as `a \| b`, and `<pre>` code with its indentation. Link URLs are dropped (the link text stays), and so are common UI lines ("Skip to content", "Copy page", "On this page", "Accept all"…) and the same text line twice in a row (code lines are never dropped). JSON, plain text and other non-HTML responses (e.g. an OpenAPI spec) are stored as they are, with only invisible characters removed. |

Not cleaned: KB **import** (`/knowledge/import`) restores an export as it was, and saved Zendesk solutions
(spec 028) are built from already clean fields.

## Dependencies

- Added: `pypdf==7.4.1` and `trafilatura==2.4.0`.
- Also added, as their new dependencies: `lxml`, `courlan`, `htmldate`, `dateparser`, `pytz`, `regex` and
  `tzlocal`.
- Removed: `PyPDF2`.

## Existing entries

Entries added before this change are not rewritten. The original PDFs aren't stored. Web pages can be cleaned
by deleting them and scraping them again. A one-off re-clean of stored text is possible as a separate step.

## Tests

`backend/tests/test_kb_clean_unit.py` covers each cleaner, a real PDF fixture with a header, a footer, page
numbers, a contents page, a table, lists and an image, and the three endpoints. The fixture was generated with
headless Chrome by `tests/fixtures/make_kb_clean_guide.py`.

## Follow-up: tabs, highlighted code, and a safety net on every write

An integrity check of the re-cleaned KB against its backup found two gaps on documentation sites:

- **Hidden tabs dropped.** Docusaurus shows alternative examples in tabs (Mesh / cardano-cli) and marks every
  tab but the first `hidden`. Elements with the `hidden` attribute or `display:none` were removed as clutter,
  which dropped real code.
  - Now only `aria-hidden` elements (decoration) are dropped for being hidden.
  - Tab panels, collapsed `<details>` and their labels (`role=tablist`) are kept.
- **Code lines glued together.** Prism draws each code line as `<div class="token-line">` without a newline
  character, so whole code blocks came out as one line.
  - `.token-line`, `.code-line`, `.line` elements and `<br>` inside `<pre>` now end lines.

A **safety net** in the two functions every KB write goes through (`upsert_knowledge_source_to_paradedb` and
`_pg_update_source`) runs the light cleaning (`clean_manual`) on the title and content. That covers KB import,
Zendesk "Save to KB" and ticket-solution entries, edits, and any path added later.

Writes made directly to the database, for example by the external agent's `kb_agent` login, bypass BridgeBot and
aren't cleaned. Adding entries through BridgeBot's API keeps them clean.
