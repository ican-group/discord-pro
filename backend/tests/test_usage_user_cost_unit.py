"""Spec 055: regular users see their tokens but every cost as 0 (for now); administrators see who started each
call and the cost per user. No server, database or network needed:
    cd backend && python -m pytest tests/test_usage_user_cost_unit.py -q"""
import asyncio
import os
import sys
from datetime import datetime, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
for k, v in {"MONGO_URL": "mongodb://127.0.0.1:9/none", "DB_NAME": "none", "JWT_SECRET": "x",
             "ADMIN_EMAIL": "a@example.com", "ADMIN_PASSWORD": "x", "APP_MODE": "api"}.items():
    os.environ.setdefault(k, v)
import server  # noqa: E402
from test_usage_admin_only_unit import Collection, Config, FakeDb  # noqa: E402


def _setup(monkeypatch):
    now = datetime.now(timezone.utc).isoformat()
    call = {"instance_id": "w1", "timestamp": now, "model_used": "claude-sonnet-5-5", "task": "zendesk_draft",
            "input_tokens": 100_000, "output_tokens": 10_000, "success": True}
    rows = [{**call, "user_id": "u1"}, {**call, "user_id": "u1"}, {**call, "user_id": "u2"}, {**call, "user_id": None}]
    monkeypatch.setattr(server, "db", FakeDb(
        llm_usage=Collection(rows), bot_config=Config(), discord_config=Config(),
        bot_instances=Collection([{"id": "w1", "name": "W", "assigned_user_ids": ["u1", "u2"]}]),
        users=Collection([{"id": "u1", "username": "alice"}, {"id": "u2", "email": "bob@example.com"}])))

    async def labels():
        return {}
    monkeypatch.setattr(server, "_key_labels", labels)


def _activity(who, **kw):
    args = {"instance_id": "w1", "task": None, "model": None, "limit": 200, "scope": None, "user": None, **kw}
    return asyncio.run(server.key_activity(current_user=who, **args))


def test_regular_user_sees_tokens_but_no_cost(monkeypatch):
    _setup(monkeypatch)
    for out in (_activity({"id": "u1", "role": "user"}),
                asyncio.run(server.my_usage(current_user={"id": "u1", "role": "user"}, task=None, model=None, limit=200))):
        assert len(out["rows"]) == 2 and all(r["cost"] == 0.0 for r in out["rows"])
        t = out["totals"]["days_30"]
        assert t["cost"] == 0.0 and t["requests"] == 2 and t["input_tokens"] == 200_000 and t["output_tokens"] == 20_000
        assert all(m["days_30"]["cost"] == 0.0 for m in out["by_model"])
        assert "by_user" not in out


def test_admin_sees_each_users_cost_and_can_filter_by_user(monkeypatch):
    _setup(monkeypatch)
    admin = {"id": "a", "role": "superadmin"}
    out = _activity(admin)
    one = 0.3  # 100K in x $2 + 10K out x $10 per million
    assert out["totals"]["days_30"]["cost"] == round(4 * one, 6)
    by_user = {u["user_id"]: u for u in out["by_user"]}
    assert by_user["u1"]["user"] == "alice" and by_user["u1"]["days_30"]["cost"] == round(2 * one, 6)
    assert by_user["u2"]["user"] == "bob@example.com" and by_user[None]["user"] is None
    assert [u["user_id"] for u in out["by_user"]][0] == "u1"  # most expensive first
    assert {r.get("user") for r in out["rows"]} == {"alice", "bob@example.com", None}
    assert [r["user_id"] for r in _activity(admin, user="u2")["rows"]] == ["u2"]
    assert [r["user_id"] for r in _activity(admin, user="bot")["rows"]] == [None]
    assert _activity(admin, user="u1")["totals"]["days_30"]["requests"] == 4  # totals stay workspace-wide


def test_admin_profile_keeps_real_cost(monkeypatch):
    _setup(monkeypatch)
    out = asyncio.run(server.my_usage(current_user={"id": "u1", "role": "superadmin"}, task=None, model=None, limit=200))
    assert out["totals"]["days_30"]["cost"] > 0
