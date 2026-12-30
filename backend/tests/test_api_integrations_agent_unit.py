"""API Integrations use only the GridScan Agent (spec 033): lookups go through the agent, with the
API Integrations key when set, and every model-using chat is logged for key activity."""
import asyncio
import os
import sys
from types import SimpleNamespace

import pytest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
for k, v in {"MONGO_URL": "mongodb://127.0.0.1:9/none", "DB_NAME": "none", "JWT_SECRET": "x",
             "ADMIN_EMAIL": "a@example.com", "ADMIN_PASSWORD": "x", "APP_MODE": "api"}.items():
    os.environ.setdefault(k, v)
import key_usage as ku  # noqa: E402
import server  # noqa: E402

GS_KEY = "sk-ant-gridscan-key-0000000000GSK1"


class Coll:
    def __init__(self, doc=None):
        self.doc, self.inserted = doc, []

    async def insert_one(self, d):
        self.inserted.append(d)

    async def find_one(self, *a, **k):
        return self.doc


@pytest.fixture
def agent(monkeypatch):
    db = SimpleNamespace(api_lookup_log=Coll(), llm_usage=Coll(), api_integrations=Coll({"id": "d", "kind": "gridscan_agent"}))
    monkeypatch.setattr(server, "db", db)
    monkeypatch.setattr(server.agentconn, "agent_url", lambda: "http://agent")
    monkeypatch.setattr(server, "_api_lookup_allowed", lambda instance_id: True)
    state = {"db": db, "calls": [], "result": {"ok": True, "reply": "1 UTxO.", "duration_ms": 9, "model": "claude-sonnet-5-5",
                                               "tool_calls": [{"tool": "address_utxos", "success": True, "status_code": 200}],
                                               "tokens_used": {"input": 2000, "output": 150}}}

    async def chat(message, session, *a, api_key=None, **k):
        state["calls"].append({"message": message, "api_key": api_key})
        return state["result"]
    monkeypatch.setattr(server.agentconn, "chat", chat)
    return state


def lookup(config, text="utxos of addr1?"):
    return asyncio.run(server._api_lookup_context("i", text, config, "web", "web:s1"))


def test_lookups_need_bot_access_and_the_agent(agent, monkeypatch):
    assert lookup({}) == {"context": "", "reply": None, "hint": ""} and agent["calls"] == []
    monkeypatch.setattr(agent["db"].api_integrations, "doc", None)        # no agent connection: no lookups
    assert lookup({"api_lookups_enabled": True})["context"] == "" and agent["calls"] == []


def test_the_api_integrations_key_is_sent_and_logged(agent):
    out = lookup({"api_lookups_enabled": True, "gridscan_api_key": GS_KEY})
    assert "1 UTxO." in out["context"] and agent["calls"][0]["api_key"] == GS_KEY
    row = agent["db"].llm_usage.inserted[-1]
    assert (row["task"], row["key_source"], row["key_id"], row["ref"]) == \
        ("gridscan_lookup", "gridscan", ku.key_id(GS_KEY), "1 API call")
    assert (row["input_tokens"], row["output_tokens"], row["model_used"]) == (2000, 150, "claude-sonnet-5-5")
    assert GS_KEY not in str(agent["db"].llm_usage.inserted)


def test_without_an_integrations_key_the_workspace_key_then_the_server_key_pays(agent, monkeypatch):
    """Spec 065: MARS has no Anthropic key of its own; BridgeBot always sends one when it has one."""
    lookup({"api_lookups_enabled": True, "api_key": "sk-workspace-key-WSK1"})
    assert agent["calls"][-1]["api_key"] == "sk-workspace-key-WSK1"
    assert agent["db"].llm_usage.inserted[-1]["key_source"] == "workspace"
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-server-key-SRV1")
    lookup({"api_lookups_enabled": True})
    assert agent["calls"][-1]["api_key"] == "sk-server-key-SRV1"
    row = agent["db"].llm_usage.inserted[-1]
    assert row["key_source"] == "server" and row["key_last4"] == "SRV1"


def test_with_no_key_anywhere_nothing_is_sent_and_no_own_key_is_recorded(agent, monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    monkeypatch.delenv("CLAUDE_API_KEY", raising=False)
    lookup({"api_lookups_enabled": True})
    assert agent["calls"][-1]["api_key"] is None
    assert agent["db"].llm_usage.inserted[-1]["key_source"] == "server"


def test_free_answers_are_not_logged_and_failures_are(agent):
    agent["result"] = {"ok": True, "reply": "From memory.", "tool_calls": [], "tokens_used": {}, "duration_ms": 1}
    lookup({"api_lookups_enabled": True})
    assert agent["db"].llm_usage.inserted == []
    agent["result"] = {"ok": False, "error": "timed out", "tool_calls": [], "duration_ms": 1}
    lookup({"api_lookups_enabled": True})
    failed = agent["db"].llm_usage.inserted[-1]
    assert failed["success"] is False and failed["task"] == "gridscan_lookup"
    assert server._gridscan_agent_errors["i"]["error"] == "timed out"


def test_key_in_use():
    assert ku.gridscan_key_in_use({"api_key": "sk-workspace-key-WSK1"})["key"]["source"] == "workspace"
    assert ku.gridscan_key_in_use({})["key"]["source"] == "server"
    assert ku.lookup_key({"gridscan_api_key": GS_KEY, "api_key": "w" * 12}) == (GS_KEY, "gridscan")
    own = ku.gridscan_key_in_use({"gridscan_api_key": GS_KEY, "gridscan_api_key_label": "Lookups account"})
    assert own["key"]["label"] == "Lookups account" and own["key"]["last4"] == "GSK1" and GS_KEY not in str(own)
    assert ku.work_label({"task": "gridscan_lookup", "ref": "3 API calls"}) == "MARS lookup (3 API calls)"
