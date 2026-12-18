"""Unit tests for Knowledge Base content cleaning (spec 042): FAQs and Tech Notes, .txt and PDF uploads, and
scraped web pages keep their real content and lose layout debris. No server, database or network needed:
    cd backend && python -m pytest tests/test_kb_clean_unit.py -q
server.py is imported with placeholder settings (it doesn't connect at import time)."""
import asyncio
import io
import os
import sys

import httpx
import pytest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
for k, v in {"MONGO_URL": "mongodb://127.0.0.1:9/none", "DB_NAME": "none", "JWT_SECRET": "x",
             "ADMIN_EMAIL": "a@example.com", "ADMIN_PASSWORD": "x", "APP_MODE": "api"}.items():
    os.environ.setdefault(k, v)
import kb_clean  # noqa: E402
import server  # noqa: E402
from fastapi import HTTPException  # noqa: E402
from starlette.datastructures import UploadFile  # noqa: E402

TX = "c1df20f8e4bd65e8c6e47cc7255b08a71c7555aeb5b71403a0c5284c98a1f6a0"
GUIDE_PDF = os.path.join(HERE, "fixtures", "kb_clean_guide.pdf")


# ── FAQs and Tech Notes ──

def test_manual_keeps_the_authors_formatting():
    text = ("How to redeem NIGHT:\n\n1. Open the wallet.\n2. Select Redeem.\n   - check the address\n"
            "```\ncardano-cli query utxo \\\n  --address addr1...\n```\n")
    cleaned, report = kb_clean.clean_manual(text)
    assert cleaned == text.strip()
    assert kb_clean.summary(report) == ""


def test_manual_removes_images_and_invisible_junk():
    text = ("Step one​.  \n\n\n\n![screenshot](https://x/y.png)\n<img src=\"a.png\" alt=\"logo\">\n"
            "data:image/png;base64," + "A" * 200 + "\n[image]\nStep two﻿\x00 ­")
    cleaned, report = kb_clean.clean_manual(text)
    assert cleaned == "Step one.\n\nStep two"
    assert report["images"] == 4 and report["invisible_characters"] >= 4
    assert "4 images" in kb_clean.summary(report)


def test_text_file_drops_page_number_lines_only():
    text = "Intro paragraph\n\n12\n\nPage 3 of 9\n- 4 -\nThe fee is 12 ADA.\n2024\n"
    cleaned, report = kb_clean.clean_text_file(text)
    assert cleaned == "Intro paragraph\n\nThe fee is 12 ADA."
    assert report["page_numbers"] == 4


# ── PDFs ──

TOPICS = ["Staking rewards are paid every epoch to the delegators of a stake pool.",
          "A redemption is final once the transaction has twenty confirmations.",
          "The wallet shows shielded NIGHT only after the viewing key is synced.",
          "Refunds for failed swaps are returned to the sending address within a day.",
          "Pool operators set a fixed cost and a margin that are taken before rewards."]


def _page(n, body, header="Midnight Network | Institutional Guide"):
    return f"{header}\n{body}\nMidnight Foundation | midnight.network | October 2026 Page {n}"


def test_pdf_running_headers_footers_and_page_numbers_go():
    headings = ["Rewards", "Redemptions", "Shielded balances", "Refunds", "Pool costs"]
    pages = [_page(n, f"{headings[n - 1]}\n{TOPICS[n - 1]}") for n in range(1, 6)]
    text, report = kb_clean.clean_pdf_pages(pages)
    assert "Institutional Guide" not in text and "midnight.network" not in text and "Page " not in text
    assert text.split("\n") == [line for n in range(5) for line in (headings[n], TOPICS[n])]
    assert report["headers_footers"] == 10


def test_pdf_with_few_pages_keeps_repeated_lines_but_not_page_numbers():
    pages = ["Fees\nThe fee is 2 ADA.\n1", "Fees\nThe refund takes 3 days.\n2"]
    text, report = kb_clean.clean_pdf_pages(pages)
    assert text.count("Fees") == 2 and "The fee is 2 ADA." in text
    assert report["page_numbers"] == 2 and not report.get("headers_footers")


def test_pdf_layout_line_breaks_and_hyphenation_are_repaired():
    page = ("Throughput, i.e., the amount of payload data processed per unit of time, is a crucial mea-\n"
            "sure of scalability for blockchain consensus mechanisms. This paper revisits the design of\n"
            "secure, high-throughput proof-of-stake protocols and other high-\n"
            "throughput designs in the permissionless setting.\n"
            "\n"
            "Steps:\n"
            "1. Open the wallet.\n"
            "2. Confirm the transaction ID " + TX + ".\n"
            "• Shielded transactions obscure the sender.\n")
    text, report = kb_clean.clean_pdf_pages([page])
    assert "a crucial measure of scalability for blockchain consensus mechanisms." in text
    assert "the design of secure, high-throughput" in text
    assert "other high-throughput designs" in text  # the document spells it with a hyphen elsewhere
    assert "Steps:\n1. Open the wallet.\n2. Confirm the transaction ID " + TX + ".\n• Shielded" in text
    assert report["joined_hyphenated_words"] == 2 and report["joined_lines"] >= 1


def test_pdf_contents_leaders_symbol_lines_and_ligatures():
    page = ("Contents\nIntroduction .......... 3\nFees . . . . . . . 7\n|\n* * *\n—\n"
            "The ofﬁcial ﬁle is ﬂagged.\n✅ Supported")
    text, report = kb_clean.clean_pdf_pages([page])
    assert text.split("\n")[:3] == ["Contents", "Introduction", "Fees"]
    assert "The official file is flagged." in text and "✅ Supported" in text
    assert report["contents_leaders"] == 2 and report["symbol_lines"] == 3


def test_pdf_pages_extracted_one_word_per_line_are_rebuilt():
    lead = "Traditional banking has always protected client confidentiality — a bank does not publish. "
    footer = "Midnight Foundation | midnight.network | October 2026 Page".split()
    bodies = [(topic + " " + lead + topic).split() for topic in TOPICS[:4]]
    pages = ["\n \n".join(["Midnight", "Network", "|", "Guide"] + body + footer + [str(n)])
             for n, body in enumerate(bodies, 1)]
    text, report = kb_clean.clean_pdf_pages(pages)
    assert report["word_per_line_pages"] == 4
    assert text.split("\n") == [" ".join(body) for body in bodies]  # dash kept, header and footer gone
    assert "Page" not in text and "midnight.network" not in text


def test_real_pdf_end_to_end():
    pypdf = pytest.importorskip("pypdf")
    pages = [p.extract_text() or "" for p in pypdf.PdfReader(GUIDE_PDF).pages]
    raw = "\n".join(pages)
    assert "Page 2" in raw and raw.count("Institutional Guide") > 2 and "......" in raw
    text, report = kb_clean.clean_pdf_pages(pages)
    assert "Page " not in text and "midnight.network" not in text and "....." not in text
    assert text.count("Institutional Guide") == 1  # the document's own title
    for kept in (TX, "Regulatory access", "1. Open the wallet.", "Shielded transactions obscure sender",
                 "Section 8: Institutional requirements"):
        assert kept in text
    assert report["headers_footers"] >= len(pages) - 1


# ── web pages ──

PAGE = """<html><head><title>Fees | Example Docs</title><script>var x=1</script><style>p{}</style></head><body>
<header class="site-header"><a href="/">Example</a><nav><a href="/a">Docs</a><a href="/b">Blog</a></nav></header>
<div id="cookie-banner">We use cookies. <button>Accept all</button></div>
<aside class="sidebar"><ul><li><a href="/x">Other page</a></li></ul></aside>
<main><article>
  <header><h1><a class="header" href="#fees">Fees</a></h1></header>
  <a class="skip-link" href="#c">Skip to content</a>
  <p>The redemption fee is <b>2 ADA</b>, see the <a href="/docs">docs</a>.</p>
  <img src="chart.png" alt="Fee chart"><figure><img src="x.png"><figcaption>Fees since 2024</figcaption></figure>
  <p>Environment configuration files available are:</p>
  <ul><li><a href="env-preview.html">Preview Testnet</a></li><li><a href="env-mainnet.html">Mainnet</a></li></ul>
  <h2>Table</h2>
  <table><tr><th>Asset</th><th>Fee</th></tr><tr><td>NIGHT</td><td>0</td></tr></table>
  <pre>cardano-cli query tip \\
  --mainnet</pre>
  <div class="share-buttons"><a>Share</a><a>Tweet</a></div>
  <p>Copy page</p>
</article></main>
<footer>© 2026 Example · Privacy · Terms</footer>
<div role="dialog" aria-label="newsletter">Subscribe to our newsletter</div>
</body></html>"""


def test_html_keeps_main_content_as_markdown_text():
    text, title, report = kb_clean.clean_html(PAGE, "https://example.com/fees")
    assert title == "Fees | Example Docs"
    assert text.startswith("# Fees\n\nThe redemption fee is 2 ADA, see the docs.")
    assert "- Preview Testnet\n- Mainnet" in text  # a list of links is content, not navigation
    assert "## Table\n\nAsset | Fee\nNIGHT | 0" in text
    assert "cardano-cli query tip \\\n  --mainnet" in text and "Fees since 2024" in text
    for junk in ("cookies", "Accept", "Blog", "Other page", "Skip to content", "Share", "Tweet", "Copy page",
                 "Privacy", "newsletter", "var x", "chart.png", "Fee chart"):
        assert junk not in text, junk
    assert report["extractor"] == "main-content" and report["page_elements_removed"] >= 3


def test_html_duplicate_labels_go_but_repeated_code_lines_stay():
    html = ("<html><body><article><h1>Files</h1><div>README.md</div><div>README.md</div>"
            "<p>" + "Real paragraph about the repository layout and what each folder holds. " * 4 + "</p>"
            "<pre>{\n  \"a\": {\n    \"b\": 1\n  }\n}\n}</pre></article></body></html>")
    text, _, report = kb_clean.clean_html(html)
    assert text.count("README.md") == 1 and report["duplicate_lines"] == 1
    assert "  }\n}\n}" in text


def test_html_without_main_markup_uses_main_text_extraction():
    pytest.importorskip("trafilatura")
    body = "".join(f"<p>Paragraph {i}: staking rewards are paid every epoch to delegators of the pool.</p>"
                   for i in range(8))
    html = (f"<html><body><div class='menu'><a href='/'>Home</a><a href='/x'>About</a></div>"
            f"<div class='content'>{body}</div><div class='footer'>© 2026 Footer text</div></body></html>")
    text, _, report = kb_clean.clean_html(html)
    assert "Paragraph 7: staking rewards are paid every epoch" in text
    assert "About" not in text and "Footer text" not in text


def test_html_github_readme_beats_the_repository_chrome():
    html = ("<html><body><main><div>Skip to content</div><div class='Box'>.github .github docs docs README.md</div>"
            "<article class='markdown-body'><h1>Ouroboros Leios</h1>"
            + "<p>Leios is an optimistic consensus protocol for Cardano that increases throughput.</p>" * 4
            + "</article></main></body></html>")
    text, _, report = kb_clean.clean_html(html)
    assert text.startswith("# Ouroboros Leios\n\nLeios is an optimistic consensus protocol")
    assert ".github" not in text and "README.md" not in text


# ── endpoints ──

def _auth(monkeypatch, saved):
    async def user(authorization):
        return {"id": "u", "role": "superadmin"}

    async def access(x_instance_id, current_user):
        return "inst"

    async def upsert(doc, embed=True):
        saved.append(dict(doc))
        doc["parts"] = 1

    monkeypatch.setattr(server, "get_current_user", user)
    monkeypatch.setattr(server, "_verify_instance_access", access)
    monkeypatch.setattr(server, "upsert_knowledge_source_to_paradedb", upsert)


def test_add_faq_is_cleaned_and_reports_it(monkeypatch):
    saved = []
    _auth(monkeypatch, saved)
    entry = server.FAQEntry(title=" Fees​ ", content="The fee is 2 ADA.\n\n\n\n![x](y.png)\n", type="tech_note")
    result = asyncio.run(server.add_faq(entry, instance_id="inst"))
    assert saved[0]["content"] == "The fee is 2 ADA." and saved[0]["title"] == "Fees"
    assert result["cleaning"]["summary"].startswith("1 images")
    with pytest.raises(HTTPException) as e:
        asyncio.run(server.add_faq(server.FAQEntry(title="t", content="![x](y.png)"), instance_id="inst"))
    assert e.value.status_code == 400


def test_upload_pdf_is_cleaned(monkeypatch):
    pytest.importorskip("pypdf")
    saved = []
    _auth(monkeypatch, saved)
    with open(GUIDE_PDF, "rb") as f:
        data = f.read()
    result = asyncio.run(server.upload_document(
        file=UploadFile(file=io.BytesIO(data), filename="guide.pdf"), title="Guide", priority=0, category="",
        x_instance_id="inst", authorization="Bearer t"))
    content = saved[0]["content"]
    assert "Page " not in content and TX in content and result["truncated"] is False
    assert "page headers/footers" in result["cleaning"]["summary"]


def test_upload_without_text_says_why(monkeypatch):
    _auth(monkeypatch, [])
    with pytest.raises(HTTPException) as e:
        asyncio.run(server.upload_document(
            file=UploadFile(file=io.BytesIO(b"\n12\n\n"), filename="empty.txt"), title="t", priority=0, category="",
            x_instance_id="inst", authorization="Bearer t"))
    assert e.value.status_code == 400 and "No text" in e.value.detail


def _scrape(monkeypatch, body, content_type):
    saved = []
    _auth(monkeypatch, saved)

    async def no_existing(instance_id, canonical):
        return None
    monkeypatch.setattr(server, "_pg_find_by_canonical_url", no_existing)
    real = httpx.AsyncClient

    def client(**kwargs):
        kwargs.pop("auth", None)
        return real(transport=httpx.MockTransport(
            lambda request: httpx.Response(200, text=body, headers={"content-type": content_type})), **kwargs)
    monkeypatch.setattr(server.httpx, "AsyncClient", client)
    result = asyncio.run(server.scrape_url_source(server.URLEntry(url="https://example.com/fees?utm_source=x"),
                                                  instance_id="inst"))
    return result, saved


def test_scraped_page_is_main_content_only(monkeypatch):
    result, saved = _scrape(monkeypatch, PAGE, "text/html; charset=utf-8")
    assert saved[0]["content"].startswith("# Fees") and "cookies" not in saved[0]["content"]
    assert saved[0]["title"] == "Fees | Example Docs" and result["cleaning"]["extractor"] == "main-content"


def test_scraped_json_is_kept_as_is(monkeypatch):
    body = '{\n  "openapi": "3.0.0",\n  "paths": {"/api/tip": {"get": {}}}\n}'
    result, saved = _scrape(monkeypatch, body, "application/json")
    assert saved[0]["content"] == body and saved[0]["title"] == "https://example.com/fees?utm_source=x"


# ── follow-up: tabbed content, highlighted code, and the safety net on every KB write ──

TABS = """<html><body><article><h1>Your first transaction</h1>
<p>Generate a key and an address, then submit a transaction with either tool below.</p>
<div class="tabs-container"><ul role="tablist"><li role="tab">Mesh</li><li role="tab">cardano-cli</li></ul>
<div role="tabpanel"><pre class="prism-code"><code><div class="token-line"><span>const tx = await builder.complete();</span></div><div class="token-line"><span>await wallet.submitTx(tx);</span></div></code></pre></div>
<div role="tabpanel" hidden><pre class="prism-code"><code><div class="token-line"><span>cardano-cli address key-gen --verification-key-file payment.vkey</span></div><div class="token-line"><span>cardano-cli address build --out-file payment.addr</span></div></code></pre></div>
</div>
<details><summary>Troubleshooting</summary><div style="display:none"><p>If the node is still syncing, wait until it reaches the tip before you submit.</p></div></details>
<span aria-hidden="true">#</span>
</article></body></html>"""


def test_hidden_tabs_and_collapsed_sections_are_content():
    text, _, _ = kb_clean.clean_html(TABS)
    assert "- Mesh\n- cardano-cli" in text  # the tab labels say which example is which
    assert "const tx = await builder.complete();\nawait wallet.submitTx(tx);" in text
    assert ("cardano-cli address key-gen --verification-key-file payment.vkey\n"
            "cardano-cli address build --out-file payment.addr") in text  # the hidden tab
    assert "Troubleshooting" in text and "wait until it reaches the tip" in text


def test_code_with_br_line_breaks():
    text, _, _ = kb_clean.clean_html("<article><h1>T</h1><p>" + "Words for length. " * 15 +
                                     "</p><pre>line one<br>line two</pre></article>")
    assert "line one\nline two" in text


class _Conn:
    def __init__(self, calls):
        self.calls = calls

    async def execute(self, sql, *args):
        self.calls.append(args)


class _Pool:
    def __init__(self):
        self.calls = []

    def acquire(self):
        pool = self

        class _Ctx:
            async def __aenter__(self):
                return _Conn(pool.calls)

            async def __aexit__(self, *exc):
                return False
        return _Ctx()


class _UpdateConn:
    def __init__(self, calls):
        self.calls = calls

    async def fetchrow(self, sql, *args):
        self.calls.append(args)
        return None


def test_every_write_path_gets_the_light_cleaning(monkeypatch):
    """Import, Zendesk saves and any future path go through upsert/_pg_update_source, which clean title and
    content; formatting stays."""
    pool, chunked = _Pool(), []

    async def prepare(source, embed=True):
        chunked.append(source["content"])
        return []

    async def write_chunks(conn, source_id, rows):
        return 0

    monkeypatch.setattr(server, "_paradedb_pool", pool)
    monkeypatch.setattr(server, "_prepare_source_chunks", prepare)
    monkeypatch.setattr(server, "_write_source_chunks", write_chunks)
    content = ("Ticket summary:\nWallet​ shows 0 ADA.\n\n\n\n![s](x.png)"
               + server._ZENDESK_SOLUTION_SEPARATOR + "1. Resync.\n   - wait for the tip  ")
    source = {"id": "z1", "instance_id": "inst", "type": "ticket_solution", "title": "Ticket﻿ 42", "content": content}
    asyncio.run(server.upsert_knowledge_source_to_paradedb(source))
    assert source["title"] == "Ticket 42"
    assert source["content"] == ("Ticket summary:\nWallet shows 0 ADA."
                                 + server._ZENDESK_SOLUTION_SEPARATOR + "1. Resync.\n   - wait for the tip")
    assert chunked == [source["content"]]

    calls = []

    class _UpdatePool(_Pool):
        def acquire(self):
            class _Ctx:
                async def __aenter__(self_inner):
                    return _UpdateConn(calls)

                async def __aexit__(self_inner, *exc):
                    return False
            return _Ctx()

    monkeypatch.setattr(server, "_paradedb_pool", _UpdatePool())
    asyncio.run(server._pg_update_source("z1", "inst", {"title": "New​ title", "priority": 2}))
    assert calls[0][2:] == ("New title", 2)
