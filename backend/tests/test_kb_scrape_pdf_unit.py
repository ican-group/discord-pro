"""Unit tests for spec 047: Scrape URL reads a linked PDF like an uploaded one and refuses other binary
files instead of saving their raw bytes. No server, database or network needed:
    cd backend && python -m pytest tests/test_kb_scrape_pdf_unit.py -q"""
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
import pypdf  # noqa: E402
import server  # noqa: E402
from fastapi import HTTPException  # noqa: E402

TX = "c1df20f8e4bd65e8c6e47cc7255b08a71c7555aeb5b71403a0c5284c98a1f6a0"
with open(os.path.join(HERE, "fixtures", "kb_clean_guide.pdf"), "rb") as _f:
    GUIDE_PDF = _f.read()
REAL_CLIENT = httpx.AsyncClient


def _with_title(data: bytes, title: str) -> bytes:
    w = pypdf.PdfWriter(clone_from=pypdf.PdfReader(io.BytesIO(data)))
    w.add_metadata({"/Title": title})
    out = io.BytesIO()
    w.write(out)
    return out.getvalue()


def _blank_pdf() -> bytes:
    w = pypdf.PdfWriter()
    w.add_blank_page(width=200, height=200)
    out = io.BytesIO()
    w.write(out)
    return out.getvalue()


def _scrape(monkeypatch, body: bytes, content_type: str, title: str = ""):
    saved = []

    async def upsert(doc, embed=True):
        saved.append(doc)

    async def no_existing(instance_id, canonical):
        return None
    monkeypatch.setattr(server, "upsert_knowledge_source_to_paradedb", upsert)
    monkeypatch.setattr(server, "_pg_find_by_canonical_url", no_existing)
    def client(**kwargs):
        kwargs.pop("auth", None)
        return REAL_CLIENT(transport=httpx.MockTransport(
            lambda request: httpx.Response(200, content=body, headers={"content-type": content_type})), **kwargs)
    monkeypatch.setattr(server.httpx, "AsyncClient", client)
    result = asyncio.run(server.scrape_url_source(
        server.URLEntry(url="https://example.com/docs/design.pdf", title=title), instance_id="inst"))
    return result, saved


def test_pdf_link_is_read_as_text(monkeypatch):
    result, saved = _scrape(monkeypatch, GUIDE_PDF, "application/pdf")
    content = saved[0]["content"]
    assert TX in content and "%PDF" not in content and "Page " not in content
    assert "page headers/footers" in result["cleaning"]["summary"]
    assert saved[0]["title"] == "https://example.com/docs/design.pdf"  # the fixture has no stored title


def test_pdf_sent_as_octet_stream_is_recognised_by_its_signature(monkeypatch):
    _, saved = _scrape(monkeypatch, GUIDE_PDF, "application/octet-stream")
    assert TX in saved[0]["content"] and "%PDF" not in saved[0]["content"]


def test_title_comes_from_the_pdf_unless_one_is_typed(monkeypatch):
    data = _with_title(GUIDE_PDF, "Leios technical design and implementation plan")
    _, saved = _scrape(monkeypatch, data, "application/pdf")
    assert saved[0]["title"] == "Leios technical design and implementation plan"
    _, saved = _scrape(monkeypatch, data, "application/pdf", title="My title")
    assert saved[0]["title"] == "My title"


def test_pdf_without_text_is_refused(monkeypatch):
    with pytest.raises(HTTPException) as e:
        _scrape(monkeypatch, _blank_pdf(), "application/pdf")
    assert e.value.status_code == 400 and "scanned PDF" in e.value.detail


@pytest.mark.parametrize("body,ctype", [
    (b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR", "image/png"),
    (b"PK\x03\x04\x14\x00\x00\x00", "application/zip"),
    (b"\x00\x01\x02binary", ""),
    (b"\xd0\xcf\x11\xe0 not really text", "application/msword"),
])
def test_other_binary_files_are_refused(monkeypatch, body, ctype):
    with pytest.raises(HTTPException) as e:
        _scrape(monkeypatch, body, ctype)
    assert e.value.status_code == 415 and "can't read" in e.value.detail


def test_json_vendor_types_are_still_text(monkeypatch):
    body = b'{"data": {"type": "pools", "id": "1"}}'
    _, saved = _scrape(monkeypatch, body, "application/vnd.api+json")
    assert saved[0]["content"] == body.decode()
