"""Spec 057: a workspace chooses the model for its on-chain lookups. No server, database or network:
    cd backend && python -m pytest tests/test_gridscan_lookup_model_unit.py -q"""
import asyncio
import json
import os
import sys

import httpx
import pytest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
for k, v in {"MONGO_URL": "mongodb://127.0.0.1:9/none", "DB_NAME": "none", "JWT_SECRET": "x",
             "ADMIN_EMAIL": "a@example.com", "ADMIN_PASSWORD": "x", "APP_MODE": "api"}.items():
    os.environ.setdefault(k, v)
import agent_connection as agentconn  # noqa: E402
import server  # noqa: E402
import ticket_agent_connection as ta  # noqa: E402
from fastapi import HTTPException  # noqa: E402

INST = "inst-1"


class BotConfig:
    def __init__(self):
        self.doc = {"instance_id": INST}

    async def update_one(self, query, ops, upsert=False):
        self.doc.update(ops.get("$set", {}))
        for k in ops.get("$unset", {}):
            self.doc.pop(k, None)

    async def find_one(self, *a, **k):
        return dict(self.doc)


@pytest.fixture
def config(monkeypatch):
    c = BotConfig()
    monkeypatch.setattr(server, "db", type("Db", (), {"bot_config": c})())
    return c


def _save(**fields):
    return asyncio.run(server.update_bot_config(server.BotConfigUpdate(**fields), instance_id=INST))


def test_choose_a_model_then_go_back_to_the_agent_default(config):
    assert _save(gridscan_model="claude-haiku-5-5")["gridscan_model"] == "claude-haiku-5-5"
    assert "gridscan_model" not in _save(gridscan_model="")
    assert "gridscan_model" not in _save(gridscan_model="  ")


def test_unknown_models_are_refused(config):
    for bad in ("gpt-4", "claude-haiku-4-5", "default"):
        with pytest.raises(HTTPException) as e:
            _save(gridscan_model=bad)
        assert e.value.status_code == 400
    assert "gridscan_model" not in config.doc


def test_the_bot_model_is_untouched(config):
    _save(model="claude-sonnet-5-5")
    _save(gridscan_model="claude-opus-5-5")
    assert config.doc["model"] == "claude-sonnet-5-5" and config.doc["gridscan_model"] == "claude-opus-5-5"


def test_lookup_model_helper():
    assert server._lookup_model({"gridscan_model": "claude-haiku-5-5"}) == "claude-haiku-5-5"
    assert server._lookup_model({}) is None and server._lookup_model(None) is None
    assert server._lookup_model({"gridscan_model": "bogus"}) is None


def test_agent_chat_sends_the_workspace_model(monkeypatch):
    sent = {}

    async def chat(message, session, **kw):
        sent.update(kw)
        return {"ok": True, "tokens_used": {}, "tool_calls": []}
    monkeypatch.setattr(agentconn, "chat", chat)
    asyncio.run(server._agent_chat(INST, {"gridscan_model": "claude-haiku-5-5"}, "q", "s", "web"))
    assert sent["model"] == "claude-haiku-5-5"
    asyncio.run(server._agent_chat(INST, {}, "q", "s", "web"))
    assert sent["model"] is None


def _posted_body(model):
    seen = {}
    real = httpx.AsyncClient

    def handler(request):
        seen.update(json.loads(request.content))
        return httpx.Response(200, json={"reply": "ok", "tool_calls": [], "tokens_used": {}})

    class Client(real):
        def __init__(self, *a, **k):
            k.pop("transport", None)
            super().__init__(*a, transport=httpx.MockTransport(handler), **k)
    agentconn.httpx.AsyncClient, saved = Client, agentconn.httpx.AsyncClient
    try:
        asyncio.run(agentconn.chat("q", "s", base="http://agent", model=model))
    finally:
        agentconn.httpx.AsyncClient = saved
    return seen


def test_connection_sends_model_only_when_chosen():
    assert _posted_body("claude-haiku-5-5")["model"] == "claude-haiku-5-5"
    assert "model" not in _posted_body(None)


def test_ticket_agent_payload_has_no_lookup_model():
    """The Ticket Agent's NIGHT check uses no model (direct GridScan tool calls), so none is sent."""
    ticket = {"id": 1, "subject": "s", "status": "open", "requester_id": 2, "description": "d"}
    assert "gridscan_model" not in ta.build_payload(INST, ticket, [], {"gridscan_model": "claude-haiku-5-5"},
                                                    [], "", None)
