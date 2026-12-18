"""Spec 046: regular users can only view the knowledge base. Every route that changes it, plus
export and import, needs an administrator (superadmin); the list of sources stays open to anyone
with access to the workspace. No server, database or network needed:
    cd backend && python -m pytest tests/test_kb_read_only_users_unit.py -q"""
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
from fastapi.routing import APIRoute  # noqa: E402
from starlette.datastructures import UploadFile  # noqa: E402

ADMIN_ONLY = {
    ("POST", "/api/knowledge/sources/faq"), ("POST", "/api/knowledge/sources/url"),
    ("DELETE", "/api/knowledge/sources/{source_id}"), ("PATCH", "/api/knowledge/sources/{source_id}/toggle"),
    ("PATCH", "/api/knowledge/sources/{source_id}/priority"), ("PUT", "/api/knowledge/sources/{source_id}"),
    ("POST", "/api/knowledge/categories/rename"), ("GET", "/api/knowledge/export"), ("POST", "/api/knowledge/import"),
}


def _deps(route):
    seen, stack = set(), [route.dependant]
    while stack:
        d = stack.pop()
        if d.call:
            seen.add(d.call)
        stack.extend(d.dependencies)
    return seen


def _routes():
    return {(m, r.path): r for r in server.app.routes if isinstance(r, APIRoute) for m in r.methods}


def test_every_kb_change_route_needs_an_administrator():
    routes = _routes()
    for key in ADMIN_ONLY:
        assert server.get_kb_admin_access in _deps(routes[key]), key
    # Any other /knowledge route that changes data must be on the list (upload checks the role itself).
    for (method, path), r in routes.items():
        if path.startswith("/api/knowledge") and method != "GET" and path != "/api/knowledge/sources/upload":
            assert (method, path) in ADMIN_ONLY, (method, path)


def test_regular_users_can_still_list_sources():
    deps = _deps(_routes()[("GET", "/api/knowledge/sources")])
    assert server.get_instance_access in deps and server.get_kb_admin_access not in deps


def test_regular_user_is_refused_and_admin_allowed(monkeypatch):
    async def access(x_instance_id, current_user):
        return x_instance_id
    monkeypatch.setattr(server, "_verify_instance_access", access)
    with pytest.raises(server.HTTPException) as e:
        asyncio.run(server.get_kb_admin_access("inst", {"id": "u", "role": "user"}))
    assert e.value.status_code == 403 and "administrator" in e.value.detail
    assert asyncio.run(server.get_kb_admin_access("inst", {"id": "a", "role": "superadmin"})) == "inst"


def test_regular_user_cannot_upload(monkeypatch):
    saved = []

    async def user(authorization):
        return {"id": "u", "role": "user"}

    async def upsert(doc, embed=True):
        saved.append(doc)
    monkeypatch.setattr(server, "get_current_user", user)
    monkeypatch.setattr(server, "upsert_knowledge_source_to_paradedb", upsert)
    with pytest.raises(server.HTTPException) as e:
        asyncio.run(server.upload_document(
            file=UploadFile(file=io.BytesIO(b"text"), filename="a.txt"), title="t", priority=0, category="",
            x_instance_id="inst", authorization="Bearer t"))
    assert e.value.status_code == 403 and saved == []
