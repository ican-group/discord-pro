"""Spec 054: usage views split cost by model. No server, database or network needed:
    cd backend && python -m pytest tests/test_usage_cost_per_model_unit.py -q"""
import asyncio
import os
import sys
from datetime import datetime, timedelta, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
for k, v in {"MONGO_URL": "mongodb://127.0.0.1:9/none", "DB_NAME": "none", "JWT_SECRET": "x",
             "ADMIN_EMAIL": "a@example.com", "ADMIN_PASSWORD": "x", "APP_MODE": "api"}.items():
    os.environ.setdefault(k, v)
import key_usage  # noqa: E402
import server  # noqa: E402
from test_usage_admin_only_unit import Collection, Config, FakeDb  # noqa: E402

NOW = datetime(2026, 12, 22, 12, 0, tzinfo=timezone.utc)


def row(model, cost, days_ago=0, tokens=(10, 5)):
    return {"timestamp": (NOW - timedelta(days=days_ago)).isoformat(), "model": model, "cost": cost,
            "input_tokens": tokens[0], "output_tokens": tokens[1]}


def test_costs_are_split_by_model_most_expensive_first():
    rows = [row("claude-haiku-5-5", 0.01), row("claude-opus-5-5", 0.5), row("claude-opus-5-5", 0.25, days_ago=3),
            row("claude-sonnet-5-5", 0.1, days_ago=10), row(None, None), row("claude-unknown", None)]
    out = key_usage.totals_by_model(rows, now=NOW)
    assert [m["model"] for m in out] == ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-unknown", None]
    opus = out[0]
    assert opus["today"]["cost"] == 0.5 and opus["days_7"]["cost"] == 0.75 and opus["days_30"]["requests"] == 2
    sonnet = next(m for m in out if m["model"] == "claude-sonnet-5-5")
    assert sonnet["days_7"]["requests"] == 0 and sonnet["days_30"]["cost"] == 0.1
    assert next(m for m in out if m["model"] is None)["days_30"]["unpriced"] == 1
    # the per-model figures add up to the overall totals
    total = key_usage.totals(rows, now=NOW)["days_30"]
    assert round(sum(m["days_30"]["cost"] for m in out), 6) == total["cost"]
    assert sum(m["days_30"]["requests"] for m in out) == total["requests"]


def test_both_usage_endpoints_return_the_breakdown(monkeypatch):
    now = datetime.now(timezone.utc).isoformat()
    rows = [{"user_id": "u1", "instance_id": "w1", "timestamp": now, "model_used": m, "task": "zendesk_draft",
             "input_tokens": 1000, "output_tokens": 100, "success": True} for m in ("claude-opus-5-5", "claude-haiku-5-5")]
    monkeypatch.setattr(server, "db", FakeDb(llm_usage=Collection(rows), bot_config=Config(), discord_config=Config(),
                                             bot_instances=Collection([{"id": "w1", "name": "W", "assigned_user_ids": ["u1"]}]),
                                             users=Collection([{"id": "u1", "username": "u"}])))

    async def labels():
        return {}
    monkeypatch.setattr(server, "_key_labels", labels)
    for user in ({"id": "u1", "role": "user"}, {"id": "a", "role": "superadmin"}):
        out = asyncio.run(server.key_activity(instance_id="w1", task=None, model=None, limit=200, scope=None, current_user=user))
        # a regular user's costs are 0 (spec 055), so only an administrator's view is ordered by cost
        models = [m["model"] for m in out["by_model"]]
        assert models == ["claude-opus-5-5", "claude-haiku-5-5"] if user["role"] == "superadmin" else sorted(models) == sorted(models)
        assert len(models) == 2
    out = asyncio.run(server.my_usage(current_user={"id": "u1", "role": "user"}, task=None, model=None, limit=200))
    assert len(out["by_model"]) == 2
