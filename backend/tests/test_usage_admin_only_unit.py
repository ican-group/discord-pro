"""Spec 053: administrators see a workspace's overall usage and activity; a regular user sees only the
Claude calls they started (Usage & activity tabs, Dashboard, My profile). The lookup log stays admin-only. No server, database or network needed:
    cd backend && python -m pytest tests/test_usage_admin_only_unit.py -q"""
import asyncio
import os
import sys

import pytest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
for k, v in {"MONGO_URL": "mongodb://127.0.0.1:9/none", "DB_NAME": "none", "JWT_SECRET": "x",
             "ADMIN_EMAIL": "a@example.com", "ADMIN_PASSWORD": "x", "APP_MODE": "api"}.items():
    os.environ.setdefault(k, v)
import jwt  # noqa: E402
import server  # noqa: E402
from fastapi.routing import APIRoute  # noqa: E402

ADMIN_ONLY = {("GET", "/api/api-integrations/usage"), ("GET", "/api/api-integrations/activity")}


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


def _matches(doc, query):
    for k, v in query.items():
        if isinstance(v, dict):
            if "$in" in v and doc.get(k) not in v["$in"]:
                return False
            if "$gte" in v and not (doc.get(k) or "") >= v["$gte"]:
                return False
        elif isinstance(doc.get(k), list):
            if v not in doc[k]:
                return False
        elif doc.get(k) != v:
            return False
    return True


class Cursor:
    def __init__(self, docs):
        self.docs = docs

    def sort(self, field, direction):
        self.docs = sorted(self.docs, key=lambda d: d.get(field) or "", reverse=direction < 0)
        return self

    async def to_list(self, n):
        return self.docs[:n]


class Collection:
    def __init__(self, docs=None):
        self.docs = list(docs or [])

    def find(self, query, projection=None):
        return Cursor([dict(d) for d in self.docs if _matches(d, query)])

    async def insert_one(self, doc):
        self.docs.append(dict(doc))


class FakeDb:
    def __init__(self, **collections):
        self.__dict__.update(collections)


def test_usage_routes_need_an_administrator():
    routes = _routes()
    for key in ADMIN_ONLY:
        assert server.get_admin_instance_access in _deps(routes[key]), key
    assert server.get_current_user in _deps(routes[("GET", "/api/me/usage")])


def test_regular_user_is_refused_and_admin_allowed(monkeypatch):
    async def access(x_instance_id, current_user):
        return x_instance_id
    monkeypatch.setattr(server, "_verify_instance_access", access)
    with pytest.raises(server.HTTPException) as e:
        asyncio.run(server.get_admin_instance_access("inst", {"id": "u", "role": "user"}))
    assert e.value.status_code == 403 and "administrator" in e.value.detail
    assert asyncio.run(server.get_admin_instance_access("inst", {"id": "a", "role": "superadmin"})) == "inst"


def _log(**kw):
    return server._log_llm_usage("inst", "s", "zendesk", "m", "m", True, 0, False, None, 10, 5, task="zendesk_summary", **kw)


def test_usage_log_records_the_signed_in_user_and_no_one_otherwise(monkeypatch):
    usage = Collection()
    monkeypatch.setattr(server, "db", FakeDb(llm_usage=usage))
    token = jwt.encode({"sub": "user-1", "email": "u@example.com", "role": "user"}, server.JWT_SECRET,
                       algorithm=server.JWT_ALGORITHM)

    async def signed_in_request():
        await server.get_current_user(authorization=f"Bearer {token}", bf_access_token=None)
        await _log()
    asyncio.run(signed_in_request())
    asyncio.run(_log())  # the bot's own work: no request, no user
    assert [d["user_id"] for d in usage.docs] == ["user-1", None]


def test_discord_bot_start_clears_the_user():
    import inspect
    assert "_usage_user.set(None)" in inspect.getsource(server.start_shared_discord_bot)


def test_my_usage_shows_only_my_calls_in_my_workspaces(monkeypatch):
    now = server.datetime.now(server.timezone.utc).isoformat()
    usage = Collection([
        {"user_id": "u1", "instance_id": "w1", "timestamp": now, "model_used": "claude-sonnet-5-5", "task": "zendesk_summary",
         "ref": "42", "input_tokens": 100, "output_tokens": 50, "success": True, "key_source": "workspace", "key_last4": "abcd"},
        {"user_id": "u2", "instance_id": "w1", "timestamp": now, "task": "zendesk_draft", "success": True},  # someone else
        {"user_id": None, "instance_id": "w1", "timestamp": now, "task": "discord_reply", "success": True},  # the bot
        {"user_id": "u1", "instance_id": "w2", "timestamp": now, "task": "zendesk_draft", "success": True},  # no longer assigned
        {"user_id": "u1", "instance_id": "w1", "timestamp": "2020-01-01T00:00:00+00:00", "task": "zendesk_draft", "success": True},
    ])
    instances = Collection([{"id": "w1", "name": "Cardano", "assigned_user_ids": ["u1"]},
                            {"id": "w2", "name": "Other", "assigned_user_ids": []}])
    monkeypatch.setattr(server, "db", FakeDb(llm_usage=usage, bot_instances=instances))
    out = asyncio.run(server.my_usage(current_user={"id": "u1", "role": "user"}, task=None, model=None, limit=200))
    assert len(out["rows"]) == 1
    row = out["rows"][0]
    assert row["workspace"] == "Cardano" and row["work"] == "Zendesk ticket summary, ticket #42"
    assert not {"key_source", "key_last4", "key_label"} & set(row)
    assert out["totals"]["days_30"]["requests"] == 1
    assert [t["value"] for t in out["tasks"]] == ["zendesk_summary"]


def _rows(now):
    return [
        {"user_id": "u1", "instance_id": "w1", "timestamp": now, "model_used": "claude-sonnet-5-5", "task": "zendesk_draft",
         "ref": "7", "input_tokens": 10, "output_tokens": 5, "success": True, "key_source": "zendesk", "key_last4": "wxyz"},
        {"user_id": "u2", "instance_id": "w1", "timestamp": now, "task": "zendesk_summary", "success": True},
        {"user_id": None, "instance_id": "w1", "timestamp": now, "task": "discord_reply", "success": True},
    ]


def test_key_activity_gives_a_regular_user_only_their_own_calls(monkeypatch):
    now = server.datetime.now(server.timezone.utc).isoformat()
    monkeypatch.setattr(server, "db", FakeDb(llm_usage=Collection(_rows(now)), bot_config=Config(), discord_config=Config(),
                                             users=Collection()))

    async def labels():
        return {}
    monkeypatch.setattr(server, "_key_labels", labels)
    mine = asyncio.run(server.key_activity(instance_id="w1", task=None, model=None, limit=200, scope="zendesk",
                                           current_user={"id": "u1", "role": "user"}))
    assert mine["mine"] is True and [r["work"] for r in mine["rows"]] == ["Zendesk suggested reply, ticket #7"]
    assert "key" not in mine and "zendesk_keys" not in mine
    assert not {"key_source", "key_last4", "key_label"} & set(mine["rows"][0])
    everyone = asyncio.run(server.key_activity(instance_id="w1", task=None, model=None, limit=200, scope=None,
                                               current_user={"id": "a", "role": "superadmin"}))
    assert len(everyone["rows"]) == 3 and "key" in everyone


class Config:
    async def find_one(self, query, projection=None):
        return {}
