"""Unit tests for Knowledge Base document uploads whose extracted text contains NUL characters.
PostgreSQL text can't hold \\x00, so before this fix a PDF that extracted with NULs failed with
'invalid byte sequence for encoding "UTF8": 0x00' and a 500. No server, database or network needed:
    cd backend && python -m pytest tests/test_kb_upload_nul_unit.py -q
server.py is imported with placeholder settings (it doesn't connect at import time)."""
import asyncio
import io
import os
import sys
import threading

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
for k, v in {"MONGO_URL": "mongodb://127.0.0.1:9/none", "DB_NAME": "none", "JWT_SECRET": "x",
             "ADMIN_EMAIL": "a@example.com", "ADMIN_PASSWORD": "x", "APP_MODE": "api"}.items():
    os.environ.setdefault(k, v)
import server  # noqa: E402
from starlette.datastructures import UploadFile  # noqa: E402


def test_pg_text_removes_nul_only():
    assert server._pg_text("a\x00b\x00") == "ab"
    assert server._pg_text("keep\ttabs\nand lines") == "keep\ttabs\nand lines"
    assert server._pg_text(["x\x00", 3, None]) == ["x", 3, None]
    assert server._pg_text(5) == 5 and server._pg_text(None) is None


def _upload(monkeypatch, filename, data, pdf_text=None):
    saved, threads = [], []

    async def user(authorization):
        return {"id": "u", "role": "superadmin"}

    async def access(x_instance_id, current_user):
        return "inst"

    async def upsert(doc, embed=True):
        saved.append(dict(doc))

    def fake_pdf_text(content_bytes):
        threads.append(threading.current_thread())
        return server.kb_clean.clean_pdf_pages([pdf_text])  # _pdf_text returns (cleaned text, report)
    monkeypatch.setattr(server, "get_current_user", user)
    monkeypatch.setattr(server, "_verify_instance_access", access)
    monkeypatch.setattr(server, "upsert_knowledge_source_to_paradedb", upsert)
    monkeypatch.setattr(server, "_pdf_text", fake_pdf_text)
    result = asyncio.run(server.upload_document(
        file=UploadFile(file=io.BytesIO(data), filename=filename), title="Guide", priority=0, category="",
        x_instance_id="inst", authorization="Bearer t"))
    return result, saved, threads


def test_pdf_with_nul_characters_is_saved_without_them(monkeypatch):
    text = "Leios\x00 overview\x00\n\n\n\nStaking\x00 rewards"
    result, saved, threads = _upload(monkeypatch, "long.pdf", b"%PDF-1.4", pdf_text=text)
    assert "\x00" not in saved[0]["content"]
    assert saved[0]["content"] == "Leios overview\n\nStaking rewards"
    assert result["original_chars"] == len(saved[0]["content"]) and result["truncated"] is False
    # Parsing ran in a worker thread, not on the event loop (a long PDF blocked the Discord bot).
    assert threads and threads[0] is not threading.main_thread()


def test_txt_with_nul_characters_is_saved_without_them(monkeypatch):
    result, saved, _ = _upload(monkeypatch, "notes.txt", "a\x00b".encode())
    assert saved[0]["content"] == "ab"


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


def test_every_kb_write_drops_nul_characters(monkeypatch):
    """The upsert itself cleans every text field, so URL scrapes, imports and other writers are covered."""
    pool, chunked = _Pool(), []

    async def prepare(source, embed=True):
        chunked.append(source["content"])
        return []

    async def write_chunks(conn, source_id, rows):
        return 0

    monkeypatch.setattr(server, "_paradedb_pool", pool)
    monkeypatch.setattr(server, "_prepare_source_chunks", prepare)
    monkeypatch.setattr(server, "_write_source_chunks", write_chunks)
    source = {"id": "s1", "instance_id": "inst", "type": "url", "title": "Ti\x00tle",
              "content": "bo\x00dy", "tags": ["t\x00ag"], "priority": 1, "url": "https://x/\x00"}
    asyncio.run(server.upsert_knowledge_source_to_paradedb(source))
    args = pool.calls[0]
    assert not any("\x00" in a for a in args if isinstance(a, str))
    assert args[3] == "Title" and args[4] == "body" and args[5] == ["tag"]
    assert chunked == ["body"] and source["content"] == "body"
