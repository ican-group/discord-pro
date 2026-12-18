"""Unit tests for choosing a category when adding to the Knowledge Base (spec 043). The category is
housekeeping for the admin's Sources list: it is saved on the entry but never reaches the bot's
search parts, their embeddings or the fingerprint they are rebuilt from. No server, database or
network needed:
    cd backend && python -m pytest tests/test_kb_category_unit.py -q"""
import asyncio
import io
import os
import sys

import pytest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
for k, v in {"MONGO_URL": "mongodb://127.0.0.1:9/none", "DB_NAME": "none", "JWT_SECRET": "x",
             "ADMIN_EMAIL": "a@example.com", "ADMIN_PASSWORD": "x", "APP_MODE": "api"}.items():
    os.environ.setdefault(k, v)
import server  # noqa: E402
from pydantic import ValidationError  # noqa: E402
from starlette.datastructures import UploadFile  # noqa: E402


@pytest.fixture
def saved(monkeypatch):
    rows = []

    async def upsert(doc, embed=True):
        rows.append(dict(doc))

    async def user(authorization):
        return {"id": "u"}

    async def access(x_instance_id, current_user):
        return "inst"

    async def no_duplicate(instance_id, canonical):
        return None
    monkeypatch.setattr(server, "upsert_knowledge_source_to_paradedb", upsert)
    monkeypatch.setattr(server, "get_current_user", user)
    monkeypatch.setattr(server, "_verify_instance_access", access)
    monkeypatch.setattr(server, "_pg_find_by_canonical_url", no_duplicate)
    return rows


def test_faq_and_tech_note_save_the_chosen_category(saved):
    r = asyncio.run(server.add_faq(server.FAQEntry(title="Fees", content="How fees work.", category="  Guides "),
                                   instance_id="inst"))
    asyncio.run(server.add_faq(server.FAQEntry(type="tech_note", title="Sync", content="Restart the node."),
                               instance_id="inst"))
    assert saved[0]["category"] == "Guides" and r["category"] == "Guides"
    assert saved[1]["category"] == ""  # none chosen: Uncategorized


def test_upload_saves_the_chosen_category(saved):
    r = asyncio.run(server.upload_document(
        file=UploadFile(file=io.BytesIO(b"Staking rewards are paid each epoch."), filename="s.txt"),
        title="Staking", priority=0, category="Staking docs", x_instance_id="inst", authorization="Bearer t"))
    assert saved[0]["category"] == "Staking docs" and r["category"] == "Staking docs"


def test_scraped_page_saves_the_chosen_category(saved, monkeypatch):
    class Resp:
        status_code, headers, text = 200, {"content-type": "text/plain"}, "Plain page text."

        def raise_for_status(self):
            pass

    class Client:
        def __init__(self, *a, **k):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return False

        async def get(self, url, headers=None):
            return Resp()
    monkeypatch.setattr(server.httpx, "AsyncClient", Client)
    asyncio.run(server.scrape_url_source(server.URLEntry(url="https://example.com/a", category="Web"),
                                         instance_id="inst"))
    assert saved[0]["category"] == "Web"


def test_category_is_limited_to_80_characters():
    with pytest.raises(ValidationError):
        server.FAQEntry(title="t", content="c", category="x" * 81)
    with pytest.raises(ValidationError):
        server.URLEntry(url="https://example.com", category="x" * 81)


def test_category_never_reaches_the_bots_search_parts(monkeypatch):
    async def no_embed(texts):
        raise AssertionError("not called with embed=False")
    monkeypatch.setattr(server, "_embed_passages", no_embed)
    base = {"id": "s1", "instance_id": "inst", "title": "Fees", "content": "How fees work."}
    plain = asyncio.run(server._prepare_source_chunks(dict(base), embed=False))
    filed = asyncio.run(server._prepare_source_chunks({**base, "category": "Secret folder"}, embed=False))
    assert plain == filed and "Secret folder" not in repr(filed)
    assert server._kb_fingerprint(base) == server._kb_fingerprint({**base, "category": "Secret folder"})


def test_moving_to_a_category_changes_only_the_category(monkeypatch):
    """Spec 044: drag-and-drop / Move to… sends only the category, including "" (Uncategorized),
    so the entry's title and content, and therefore its search parts, are not touched."""
    calls = []

    async def update(source_id, instance_id, fields):
        calls.append(dict(fields))
        return {"id": source_id, **fields}
    monkeypatch.setattr(server, "_pg_update_source", update)
    asyncio.run(server.update_source("s1", server.SourceUpdate(category=" Wallets "), instance_id="inst"))
    asyncio.run(server.update_source("s1", server.SourceUpdate(category=""), instance_id="inst"))
    assert [sorted(c) for c in calls] == [["category", "updated_at"]] * 2
    assert calls[0]["category"] == "Wallets" and calls[1]["category"] == ""
