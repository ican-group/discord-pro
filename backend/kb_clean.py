"""Knowledge Base content cleaning (spec 042).

Every way of adding to the Knowledge Base runs its text through one of these before it is stored, split into
parts and embedded, so search and answers see the real content and not layout debris:

- ``clean_manual``: FAQs and Tech Notes typed or pasted by an admin. Conservative: the author's own line
  breaks, lists and indentation are kept; only invisible or pasted junk is removed.
- ``clean_pdf_pages``: PDF uploads, page by page. Removes running headers and footers, page numbers, table-of-
  contents dot leaders, symbol-only lines; rejoins words split by end-of-line hyphens, lines wrapped by the
  page layout, and pages extracted one word per line.
- ``clean_html``: web pages. Takes the page's main content (``<article>``/``<main>``, else trafilatura's
  main-text extraction) without menus, headers, footers, cookie banners, share buttons, forms, images or
  scripts, and keeps headings, lists and tables as plain Markdown-style text.
- ``clean_text_file``: .txt uploads (manual cleaning plus page-number lines).

Each returns ``(text, report)``; ``report`` counts what was removed so the admin can be told.
"""
from __future__ import annotations

import math
import re
import unicodedata
from collections import Counter
from typing import Iterable

# ── shared character-level cleaning ──

_LIGATURES = {"ﬀ": "ff", "ﬁ": "fi", "ﬂ": "fl", "ﬃ": "ffi", "ﬄ": "ffl",
              "ﬅ": "st", "ﬆ": "st"}
_INVISIBLE = re.compile("[­​‌‍⁠﻿￼�]")  # soft hyphen, zero-width, BOM, object/replacement chars
_CONTROL = re.compile(r"[\x00-\x08\x0b\x0e-\x1f\x7f]")                        # keeps \t \n \r and \x0c (handled below)
_SPACES = re.compile("[   -   　]")
_MD_IMAGE = re.compile(r"!\[[^\]\n]*\]\([^)\n]*\)")
_HTML_IMG = re.compile(r"<(?:img|picture|svg|figure)\b[^>]*>(?:.*?</(?:picture|svg|figure)>)?", re.I | re.S)
_DATA_URI = re.compile(r"data:[a-z]+/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]{40,}", re.I)
_IMAGE_PLACEHOLDER = re.compile(r"^\s*\[?(?:image|img|picture|photo|figure|graphic|logo|icon)(?:\s*\d+)?\]?\s*:?\s*$", re.I)


def _new_report() -> dict:
    return {"chars_before": 0, "chars_after": 0}


def _bump(report: dict, key: str, n: int = 1) -> None:
    if n:
        report[key] = report.get(key, 0) + n


def _characters(text: str, report: dict) -> str:
    """Invisible and control characters, ligatures, odd spaces, embedded images. Line structure is kept."""
    text = text.replace("\r\n", "\n").replace("\r", "\n").replace("\x0c", "\n")
    for lig, plain in _LIGATURES.items():
        text = text.replace(lig, plain)
    before = len(text)
    text = _INVISIBLE.sub("", _CONTROL.sub("", text))
    _bump(report, "invisible_characters", before - len(text))
    text = _SPACES.sub(" ", text)
    for pattern, key in ((_MD_IMAGE, "images"), (_HTML_IMG, "images"), (_DATA_URI, "images")):
        text, n = pattern.subn("", text)
        _bump(report, key, n)
    return text


def _tidy_lines(lines: Iterable[str], report: dict, keep_indent: bool) -> str:
    """Trailing spaces, runs of spaces inside a line, image placeholders, and runs of blank lines."""
    out: list[str] = []
    for line in lines:
        line = line.rstrip()
        if keep_indent:
            indent = line[: len(line) - len(line.lstrip(" \t"))]
            line = indent + re.sub(r"[ \t]{2,}", " ", line.lstrip(" \t"))
        else:
            line = re.sub(r"[ \t]+", " ", line).strip()
        if line and _IMAGE_PLACEHOLDER.match(line):
            _bump(report, "images")
            continue
        out.append(line)
    text = "\n".join(out)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def _finish(text: str, report: dict, original: str) -> tuple[str, dict]:
    report["chars_before"] = len(original)
    report["chars_after"] = len(text)
    return text, report


# ── FAQs, Tech Notes, text files ──

def clean_manual(text: str) -> tuple[str, dict]:
    """Admin-written content: remove only what is never content (invisible characters, embedded images,
    trailing spaces, extra blank lines). Line breaks, lists and indentation stay as written."""
    report = _new_report()
    original = text or ""
    cleaned = _tidy_lines(_characters(original, report).split("\n"), report, keep_indent=True)
    return _finish(cleaned, report, original)


_PAGE_NUMBER_LINE = re.compile(r"^\s*(?:[-–—]\s*)?(?:page\s*)?\d{1,4}(?:\s*(?:of|/)\s*\d{1,4})?(?:\s*[-–—])?\s*$", re.I)


def clean_text_file(text: str) -> tuple[str, dict]:
    """.txt uploads: manual cleaning plus stand-alone page-number lines ("12", "Page 3 of 9", "- 4 -")."""
    report = _new_report()
    original = text or ""
    lines = []
    for line in _characters(original, report).split("\n"):
        if _PAGE_NUMBER_LINE.match(line) and line.strip():
            _bump(report, "page_numbers")
            continue
        lines.append(line)
    return _finish(_tidy_lines(lines, report, keep_indent=True), report, original)


# ── PDFs ──

_TOKEN_DIGITS = re.compile(r"\d+")
_DOT_LEADER = re.compile(r"\s*(?:\.\s?){4,}\s*\d{1,4}\s*$")  # "Introduction ........ 3"
_LIST_START = re.compile(r"^\s*(?:[-–•·*▪◦●○■□➢➤→✓✔✗✘]|\(?\d{1,3}[.)]|\(?[a-zA-Z][.)]|[ivxIVX]{1,4}[.)])\s+")
_SENTENCE_END = re.compile(r"[.!?:;)\]\"'”’]$")


def _norm(token: str) -> str:
    return _TOKEN_DIGITS.sub("#", token.lower())


def _is_word_per_line(lines: list[str]) -> bool:
    """Some PDFs extract with each word on its own line (often separated by lines holding one space)."""
    words = [l.strip() for l in lines if l.strip()]
    if len(words) < 30:
        return False
    single = sum(1 for w in words if " " not in w)
    return single / len(words) >= 0.8


def _page_units(page: str) -> tuple[list[str], bool]:
    """(lines, word_per_line) for one page; a word-per-line page becomes one line per word."""
    lines = page.split("\n")
    if _is_word_per_line(lines):
        return [l.strip() for l in lines if l.strip()], True
    return [l.strip() for l in lines], False


def _repeated_edge(pages: list[list[str]], from_end: bool, min_pages: int, max_lines: int) -> int:
    """Length (in non-blank lines) of the longest run of lines at the top (or bottom) of pages that is the
    same on at least min_pages pages, with numbers ignored ("Page 3" == "Page 4"). 0 when there is none.
    Only short lines can be header/footer lines, so a repeated paragraph is never taken for one."""
    best = 0
    for k in range(1, max_lines + 1):
        keys = []
        for lines in pages:
            content = [l for l in lines if l]
            edge = content[-k:] if from_end else content[:k]
            keys.append(tuple(_norm(l) for l in edge) if len(content) > k else None)
        counts = Counter(k_ for k_ in keys if k_)
        if not counts:
            break
        key, n = counts.most_common(1)[0]
        if n < min_pages or len(key[-1] if not from_end else key[0]) > 120:
            break
        # A single repeated line must look like layout (has a number, or is short), not a repeated sentence.
        if k == 1 and not ("#" in key[0] or len(key[0]) <= 80):
            break
        best = k
    return best


def _strip_edges(pages: list[list[str]], report: dict, word_per_line: bool) -> list[list[str]]:
    n = len(pages)
    if n < 3:
        min_pages = n + 1  # too few pages to tell a header from content: only page numbers are removed
    else:
        min_pages = max(3, math.ceil(n * 0.4))
    # Header/footer: up to 3 lines; on pages extracted one word per line, up to 25 words.
    max_lines = 25 if word_per_line else 3
    top = _repeated_edge(pages, False, min_pages, max_lines) if n >= 3 else 0
    bottom = _repeated_edge(pages, True, min_pages, max_lines) if n >= 3 else 0
    top_keys = Counter()
    bottom_keys = Counter()
    for lines in pages:
        content = [l for l in lines if l]
        if top and len(content) > top:
            top_keys[tuple(_norm(l) for l in content[:top])] += 1
        if bottom and len(content) > bottom:
            bottom_keys[tuple(_norm(l) for l in content[-bottom:])] += 1
    top_key = top_keys.most_common(1)[0][0] if top_keys else None
    bottom_key = bottom_keys.most_common(1)[0][0] if bottom_keys else None
    out = []
    for lines in pages:
        content_idx = [i for i, l in enumerate(lines) if l]
        drop = set()
        room = len(content_idx) > top + bottom  # never empty a page: what's left must hold some content
        if room and top_key and tuple(_norm(lines[i]) for i in content_idx[:top]) == top_key:
            drop.update(content_idx[:top])
            _bump(report, "headers_footers")
        if room and bottom_key and tuple(_norm(lines[i]) for i in content_idx[-bottom:]) == bottom_key:
            drop.update(content_idx[-bottom:])
            _bump(report, "headers_footers")
        # Stand-alone page numbers in the first or last two lines of a page.
        remaining = [i for i in content_idx if i not in drop]
        for i in remaining[:2] + remaining[-2:]:
            if _PAGE_NUMBER_LINE.match(lines[i]) and i not in drop:
                drop.add(i)
                _bump(report, "page_numbers")
        out.append([l for i, l in enumerate(lines) if i not in drop])
    return out


def _is_symbol_only(line: str) -> bool:
    """Lines with no letters, digits or emoji, e.g. "|", "•", "—", "* * *"."""
    return bool(line) and all(unicodedata.category(c)[0] in "PZ" or unicodedata.category(c) in ("Sm", "Sk")
                              for c in line)


def _dehyphenate(text: str, report: dict) -> str:
    """"mea-\\nsure" -> "measure"; keeps the hyphen when the document writes the word with one elsewhere
    ("high-\\nthroughput" stays "high-throughput" if "high-throughput" appears in the text)."""
    hyphenated = set(re.findall(r"\b([A-Za-z]{2,}-[a-z]{2,})\b", text))

    def join(m: re.Match) -> str:
        left, right = m.group(1), m.group(2)
        _bump(report, "joined_hyphenated_words")
        return f"{left}-{right}" if f"{left}-{right}" in hyphenated else left + right
    return re.sub(r"\b([A-Za-z]{2,})-\n[ \t]*([a-z]{2,})", join, text)


def _unwrap(lines: list[str], report: dict) -> list[str]:
    """Join lines that the page layout wrapped mid-sentence; keep headings, list items and short lines."""
    long_lines = sorted(len(l) for l in lines if len(l) > 20)
    width = long_lines[int(len(long_lines) * 0.75)] if long_lines else 0
    out: list[str] = []
    for line in lines:
        if out and out[-1] and line:
            prev = out[-1]
            continues = line[0].islower() or line[0] in ",;)]"
            wrapped = width and len(prev) >= width * 0.7 and not _SENTENCE_END.search(prev)
            if not _LIST_START.match(line) and (continues or (wrapped and not prev.endswith(":"))):
                out[-1] = prev + " " + line
                _bump(report, "joined_lines")
                continue
        out.append(line)
    return out


def clean_pdf_pages(pages: list[str]) -> tuple[str, dict]:
    report = _new_report()
    original = "\n".join(pages)
    units = []
    for page in pages:
        lines, word_per_line = _page_units(_characters(page or "", report))
        if word_per_line:
            _bump(report, "word_per_line_pages")
        units.append((lines, word_per_line))
    mostly_words = sum(w for _, w in units) * 2 > len(units)
    stripped = _strip_edges([lines for lines, _ in units], report, mostly_words)
    blocks = []
    for lines, (_, word_per_line) in zip(stripped, units):
        kept = []
        for line in lines:
            line = re.sub(r"[ \t]+", " ", line).strip()
            if _DOT_LEADER.search(line):
                line = _DOT_LEADER.sub("", line)
                _bump(report, "contents_leaders")
            if _is_symbol_only(line) and not word_per_line:  # there "—" or "|" is a word of a sentence
                _bump(report, "symbol_lines")
                continue
            kept.append(line)
        if word_per_line:  # one long line per page; sentences survive, the layout never existed
            blocks.append(" ".join(l for l in kept if l))
        else:
            blocks.append("\n".join(kept))
    text = _dehyphenate("\n".join(b for b in blocks if b.strip()), report)
    lines = _unwrap(text.split("\n"), report)
    cleaned = _tidy_lines(lines, report, keep_indent=False)
    return _finish(cleaned, report, original)


# ── web pages ──

_BOILERPLATE_TAGS = ["script", "style", "noscript", "template", "nav", "footer", "aside", "form",
                     "button", "input", "select", "textarea", "label", "iframe", "svg", "canvas", "img",
                     "picture", "video", "audio", "source", "track", "map", "object", "embed", "dialog",
                     "menu", "link", "meta"]
# Not "tablist" or hidden elements: docs sites put alternative code examples in tabs (cardano-cli / Mesh / Lucid),
# and every tab but the first is hidden in the HTML. The tab labels and all panels are content.
_BOILERPLATE_ROLES = {"navigation", "banner", "contentinfo", "search", "dialog", "alertdialog", "menu",
                      "menubar", "toolbar", "complementary"}
_BOILERPLATE_NAMES = re.compile(
    r"(?:^|[\s_-])(?:cookie|consent|gdpr|newsletter|subscribe|signup|share|sharing|social|breadcrumbs?|"
    r"sidebar|toc|table-of-contents|skip|skiplink|modal|popup|banner|advert|ads?|sponsor|promo|related|"
    r"comments?|pagination|pager|edit-?this|feedback|rating|site-?footer|page-?footer|site-?header|navbar|"
    r"navigation|sidenav|menu|announcement)"
    r"(?:$|[\s_-])", re.I)
_UI_LINES = {"skip to content", "skip to main content", "copy page", "copy", "copied!", "on this page",
             "edit this page", "share", "print", "back to top", "scroll to top", "previous", "next",
             "read more", "show more", "loading...", "loading…", "menu", "close", "dismiss", "dismiss alert",
             "toggle navigation", "search", "sign in", "sign up", "log in", "subscribe", "accept", "accept all",
             "reject all", "cookie settings", "was this page helpful?", "yes", "no", "table of contents"}


_HEADINGS = ["h1", "h2", "h3"]


def _drop_boilerplate(root) -> int:
    removed = 0
    for tag in root.find_all(_BOILERPLATE_TAGS):
        tag.decompose()
        removed += 1
    for tag in root.find_all("header"):  # a site header goes; an article's own header holds its title
        if not tag.find(_HEADINGS):
            tag.decompose()
            removed += 1
    for tag in root.find_all(True):
        if getattr(tag, "decomposed", False):
            continue
        attrs = getattr(tag, "attrs", None) or {}
        role = (attrs.get("role") or "").lower()
        names = " ".join([attrs.get("id") or ""] + list(attrs.get("class") or []))
        # aria-hidden marks decoration (icons, anchor symbols). Content that is merely not shown yet (other tabs,
        # collapsed sections: the hidden attribute or display:none) is kept.
        hidden = attrs.get("aria-hidden") == "true"
        by_name = names and _BOILERPLATE_NAMES.search(names) and tag.name not in _HEADINGS \
            and not tag.find(_HEADINGS)
        if role in _BOILERPLATE_ROLES or hidden or by_name:
            tag.decompose()
            removed += 1
    return removed


def _main_root(soup):
    """The element the page marks as its main content, if any: the largest <article>, else <main>."""
    articles = soup.find_all("article")
    if articles:
        return max(articles, key=lambda a: len(a.get_text(" ", strip=True)))
    return soup.find("main") or soup.find(attrs={"role": "main"})


def _code_text(pre) -> str:
    """Code with its line breaks. Highlighters such as Prism (Docusaurus) draw each line as its own element
    (<div class="token-line">) without newline characters, and some use <br>."""
    for br in pre.find_all("br"):
        br.replace_with("\n")
    lines = pre.select(".token-line, .code-line, .line")
    if lines:
        return "\n".join(line.get_text().rstrip() for line in lines).strip("\n")
    return pre.get_text().strip("\n")


def _to_text(root) -> str:
    """Block structure as plain Markdown-style text: headings, list items, table rows, paragraphs, code."""
    from bs4 import NavigableString, Tag
    out: list[str] = []

    def inline(node) -> str:
        text = re.sub(r"\s+", " ", node.get_text(" ", strip=True)).strip()
        # get_text(" ") puts a space at every tag edge: "the <a>docs</a>." -> "the docs ."
        text = re.sub(r"\s+([.,;:!?%)\]}])", r"\1", text)
        return re.sub(r"([(\[{])\s+", r"\1", text)

    def walk(node, depth=0):
        for child in node.children:
            if isinstance(child, NavigableString):
                text = re.sub(r"\s+", " ", str(child)).strip()
                if text:
                    out.append(text)
                continue
            if not isinstance(child, Tag):
                continue
            name = child.name
            if name in ("h1", "h2", "h3", "h4", "h5", "h6"):
                text = inline(child)
                if text:
                    out.extend(["", "#" * int(name[1]) + " " + text.lstrip("#").strip(), ""])
            elif name in ("ul", "ol"):
                out.append("")
                walk_list(child, depth)
                out.append("")
            elif name == "table":
                out.append("")
                for row in child.find_all("tr"):
                    cells = [inline(c) for c in row.find_all(["th", "td"])]
                    if any(cells):
                        out.append(" | ".join(cells))
                out.append("")
            elif name == "pre":
                code = _code_text(child)
                if code.strip():
                    out.extend(["", code, ""])
            elif name in ("p", "blockquote", "dd", "dt", "figcaption", "summary", "caption"):
                text = inline(child)
                if text:
                    out.extend(["", text, ""])
            elif name == "br":
                out.append("")
            elif name in ("div", "section", "article", "main", "header", "details", "dl", "figure", "center",
                          "address", "hgroup", "body"):
                out.append("")  # block containers end a line, so neighbouring blocks don't run together
                walk(child, depth)
                out.append("")
            else:
                walk(child, depth)

    def walk_list(lst, depth):
        for i, li in enumerate(lst.find_all("li", recursive=False), 1):
            nested = li.find_all(["ul", "ol"], recursive=False)
            for n in nested:
                n.extract()
            text = inline(li)
            if text:
                out.append("  " * depth + (f"{i}. " if lst.name == "ol" else "- ") + text)
            for n in nested:
                walk_list(n, depth + 1)

    walk(root)
    # Inline text nodes collected one by one become lines; join consecutive inline fragments.
    lines, buf = [], []
    for piece in out:
        if piece == "" or piece.startswith(("#", "- ", "  ")) or re.match(r"^\d+\. ", piece) or " | " in piece \
                or "\n" in piece:
            if buf:
                lines.append(" ".join(buf))
                buf = []
            lines.append(piece)
        else:
            buf.append(piece)
    if buf:
        lines.append(" ".join(buf))
    return "\n".join(lines)


def _strip_markdown_links(text: str) -> str:
    text = re.sub(r"(?<!!)\[([^\]\n]+)\]\((?:[^)\s]+)(?:\s+\"[^\"]*\")?\)", r"\1", text)
    return text


def _drop_ui_lines(text: str, report: dict) -> str:
    out, prev = [], None
    for line in text.split("\n"):
        key = line.strip().lower()
        if key in _UI_LINES:
            _bump(report, "menu_lines")
            continue
        # The same words twice in a row (icon label + text, mobile + desktop copy). Compared with indentation and
        # only for lines with letters, so repeated code lines like "}" or "  ]," are never touched.
        if line == prev and re.search(r"[A-Za-z]{2,}", line):
            _bump(report, "duplicate_lines")
            continue
        out.append(line)
        prev = line if line.strip() else prev
    return "\n".join(out)


def clean_html(html: str, url: str = "") -> tuple[str, str, dict]:
    """(text, page title, report). Main content only, as Markdown-style text."""
    from bs4 import BeautifulSoup
    report = _new_report()
    soup = BeautifulSoup(html or "", "html.parser")
    title = ""
    if soup.title and soup.title.string:
        title = soup.title.string.strip()
    page_text = soup.get_text("\n", strip=True)
    root = _main_root(soup)
    text = ""
    if root is not None:
        _bump(report, "page_elements_removed", _drop_boilerplate(root))
        text = _to_text(root)
        report["extractor"] = "main-content"
    if len(text.strip()) < 200:
        try:
            import trafilatura
            extracted = trafilatura.extract(html, url=url or None, include_tables=True, include_images=False,
                                            include_links=False, include_comments=False, favor_recall=True,
                                            output_format="markdown")
        except Exception:
            extracted = None
        if extracted and len(extracted.strip()) > len(text.strip()):
            text, report["extractor"] = extracted, "trafilatura"
    if len(text.strip()) < 200:  # nothing recognisable as main content: whole page minus boilerplate
        body = soup.body or soup
        _bump(report, "page_elements_removed", _drop_boilerplate(body))
        fallback = _to_text(body)
        if len(fallback.strip()) > len(text.strip()):
            text, report["extractor"] = fallback, "whole-page"
    text = _strip_markdown_links(_characters(text, report))
    text = _drop_ui_lines(text, report)
    cleaned = _tidy_lines(text.split("\n"), report, keep_indent=True)
    report["chars_before"] = len(page_text)
    report["chars_after"] = len(cleaned)
    return cleaned, title, report


def summary(report: dict) -> str:
    """One sentence for the admin: what cleaning removed."""
    parts = []
    labels = (("headers_footers", "page headers/footers"), ("page_numbers", "page numbers"),
              ("images", "images"), ("joined_lines", "broken lines joined"),
              ("joined_hyphenated_words", "hyphenated words rejoined"),
              ("word_per_line_pages", "one-word-per-line pages repaired"),
              ("contents_leaders", "contents dot leaders"), ("symbol_lines", "symbol-only lines"),
              ("menu_lines", "menu/button lines"), ("duplicate_lines", "duplicate lines"),
              ("page_elements_removed", "menus, banners and other page elements"),
              ("invisible_characters", "invisible characters"))
    for key, label in labels:
        if report.get(key):
            parts.append(f"{report[key]:,} {label}")
    return "; ".join(parts)
