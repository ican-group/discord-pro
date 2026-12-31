"""Spec 027: external Ticket Analysis Agent connection. No server, database, Zendesk or network:
    cd backend && python -m pytest tests/test_ticket_agent_connection_unit.py -q
server.py is imported with placeholder settings (it doesn't connect at import time)."""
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
import server  # noqa: E402
import third_party_policy  # noqa: E402
import ticket_agent_connection as ta  # noqa: E402
from fastapi import HTTPException  # noqa: E402

TICKET = {"id": 42, "subject": "Deposit missing", "status": "open", "requester_id": 7, "description": "d"}
HISTORY = [
    {"id": 1, "author_id": 7, "created_at": "2026-12-01T10:00:00Z", "public": True, "body": "Where is my ADA?",
     "attachments": ["shot.png"], "role": "end-user"},
    {"id": 2, "author_id": 9, "created_at": "2026-12-01T11:00:00Z", "public": False, "body": "checking",
     "attachments": [], "role": "agent"},
]
RESULT = {
    "run_id": "r1", "model": "claude-sonnet-5-5", "summary": " The customer is missing a deposit. ",
    "solution": {"status": "supported", "draft": "Check the explorer.", "reason": "FAQ covers it"},
    "sources": {"knowledge": [{"source_id": "s1", "title": "Deposits FAQ", "linked": False}],
                "ticket_solutions": [], "urls": [], "documents": [],
                "linked_not_sent": [{"source_id": "s9", "title": "Old note", "linked": True}]},
    "debug": {"usage": {"input_tokens": 1200, "output_tokens": 300, "calls": 3}},
}


@pytest.fixture
def agent_env(monkeypatch):
    monkeypatch.setenv("TICKET_AGENT_URL", "http://127.0.0.1:8001/")
    monkeypatch.setenv("TICKET_AGENT_ACCESS_KEY", "k" * 40)


# ── connection helpers ──

def test_not_available_without_url(monkeypatch):
    monkeypatch.delenv("TICKET_AGENT_URL", raising=False)
    assert not ta.available()
    assert not ta.uses_agent({"zendesk_ticket_engine": "external"})


def test_zendesk_uses_the_agent_unless_the_workspace_turned_it_off(agent_env):
    # Spec 066: on by default for every workspace; the old Built-in / External choice is still ignored.
    assert ta.agent_url() == "http://127.0.0.1:8001"
    assert ta.uses_agent({"zendesk_ticket_engine": "external"})
    assert ta.uses_agent({"zendesk_ticket_engine": "builtin"})
    assert ta.uses_agent({}) and ta.uses_agent(None)
    assert ta.uses_agent({"ticket_agent_enabled": True})
    assert not ta.uses_agent({"ticket_agent_enabled": False})


def test_zendesk_persona_and_instructions_fall_back_to_the_chat_bot_until_saved():
    chat = {"persona": "Chat P", "custom_instructions": "Chat C"}
    payload = ta.build_payload("inst", TICKET, HISTORY, chat, [], "", None)
    assert payload["persona"] == "Chat P" and payload["custom_instructions"].endswith("Workspace rules:\nChat C")
    own = {**chat, "zendesk_persona": "ZD P", "zendesk_custom_instructions": ""}
    payload = ta.build_payload("inst", TICKET, HISTORY, own, [], "", None)
    # saved empty stays empty: only the built-in third-party rule is sent (spec 048)
    assert payload["persona"] == "ZD P" and payload["custom_instructions"] == third_party_policy.rule("workspace rules that follow")
    assert ta.zendesk_setting(None, "persona") == ""


def test_zendesk_prompt_uses_the_zendesk_persona_and_instructions():
    import server
    config = {"name": "Bot", "persona": "Chat persona", "custom_instructions": "Chat rules",
              "zendesk_persona": "Zendesk persona", "zendesk_custom_instructions": "Zendesk rules",
              "zendesk_summary_instructions": "Summary rules"}
    draft = server._zendesk_bot_settings_prompt(config, "draft")
    assert "Zendesk persona" in draft and "Zendesk rules" in draft
    assert "Chat persona" not in draft and "Chat rules" not in draft
    summary = server._zendesk_bot_settings_prompt(config, "summary")
    assert "Zendesk persona" in summary and "Summary rules" in summary
    # the Zendesk rules reach summaries only as the do-not-mention list (spec 048/050)
    assert "Zendesk workspace rules (only for which third parties not to mention):\nZendesk rules" in summary


def test_payload_carries_thread_roles_and_settings():
    config = {"persona": "P", "name": "Bot", "custom_instructions": "C", "zendesk_summary_instructions": "S"}
    payload = ta.build_payload("inst", TICKET, HISTORY, config, ["s1"], "sk-x", "claude-opus-5-5")
    assert payload["instance_id"] == "inst" and payload["model"] == "claude-opus-5-5"
    assert payload["api_key"] == "sk-x" and payload["linked_source_ids"] == ["s1"]
    assert (payload["persona"], payload["bot_name"], payload["custom_instructions"],
            payload["summary_instructions"]) == ("P", "Bot", ta.with_third_party_rule("C"), "S")
    assert payload["ticket"]["requester_id"] == 7
    assert [c["role"] for c in payload["ticket"]["comments"]] == ["end-user", "agent"]
    assert payload["ticket"]["comments"][0]["attachments"] == ["shot.png"]
    bare = ta.build_payload("inst", TICKET, HISTORY, {}, [], "", None)
    assert "model" not in bare and "api_key" not in bare and "spam" not in bare


def test_payload_carries_suspected_or_confirmed_spam_only():
    suspected = ta.build_payload("inst", TICKET, HISTORY, {}, [], "", None, {"state": "suspected", "reason": "SEO"})
    assert suspected["spam"] == {"state": "suspected", "reason": "SEO"}
    assert ta.build_payload("inst", TICKET, HISTORY, {}, [], "", None, {"state": "spam"})["spam"] == \
        {"state": "spam", "reason": ""}
    for state in ("clear", None, "unchecked"):
        assert "spam" not in ta.build_payload("inst", TICKET, HISTORY, {}, [], "", None, {"state": state})


def test_cache_key_changes_with_thread_settings_links_and_key():
    base = ta.build_payload("inst", TICKET, HISTORY, {}, [], "sk-a", None)
    key = ta.cache_key(base)
    assert key == ta.cache_key(ta.build_payload("inst", TICKET, HISTORY, {}, [], "sk-a", None))
    assert "sk-a" not in key
    for other in (ta.build_payload("inst", TICKET, HISTORY[:1], {}, [], "sk-a", None),
                  ta.build_payload("inst", TICKET, HISTORY, {"persona": "new"}, [], "sk-a", None),
                  ta.build_payload("inst", TICKET, HISTORY, {}, ["s1"], "sk-a", None),
                  ta.build_payload("inst", TICKET, HISTORY, {}, [], "sk-b", None),
                  ta.build_payload("inst", TICKET, HISTORY, {}, [], "sk-a", None, {"state": "suspected"})):
        assert ta.cache_key(other) != key


def test_cache_shares_one_run_between_concurrent_callers():
    calls = []

    async def run():
        calls.append(1)
        await asyncio.sleep(0.05)
        return {"summary": "s"}

    async def main():
        cache = ta.AnalysisCache()
        (a, fresh_a), (b, fresh_b) = await asyncio.gather(cache.get_or_run("k", run), cache.get_or_run("k", run))
        (c, fresh_c) = await cache.get_or_run("k", run)
        return a is b is c, sorted([fresh_a, fresh_b]), fresh_c

    same, fresh, later = asyncio.run(main())
    assert same and fresh == [False, True] and later is False and len(calls) == 1


def test_cache_does_not_keep_failures():
    attempts = []

    async def run():
        attempts.append(1)
        if len(attempts) == 1:
            raise ta.TicketAgentError("boom")
        return {"summary": "ok"}

    async def main():
        cache = ta.AnalysisCache()
        with pytest.raises(ta.TicketAgentError):
            await cache.get_or_run("k", run)
        return await cache.get_or_run("k", run)

    assert asyncio.run(main()) == ({"summary": "ok"}, True)


def test_cache_expires():
    async def main():
        cache = ta.AnalysisCache(ttl=0)
        await cache.get_or_run("k", lambda: asyncio.sleep(0, {"n": 1}))
        return await cache.get_or_run("k", lambda: asyncio.sleep(0, {"n": 2}))
    assert asyncio.run(main()) == ({"n": 2}, True)


def _client(status, body):
    def handler(request):
        handler.request = request
        return httpx.Response(status, json=body) if not isinstance(body, str) else httpx.Response(status, text=body)
    return httpx.AsyncClient(transport=httpx.MockTransport(handler)), handler


def test_analyze_sends_key_and_returns_result(agent_env):
    client, handler = _client(200, RESULT)
    assert asyncio.run(ta.analyze({"instance_id": "i"}, client)) == RESULT
    assert str(handler.request.url) == "http://127.0.0.1:8001/api/analyze"
    assert handler.request.headers["x-access-key"] == "k" * 40


@pytest.mark.parametrize("status,body,expected", [
    (401, {"detail": "Missing or invalid access key"}, "rejected this workspace's key"),
    (403, {"detail": "This key can't be used for that workspace"}, "refused this workspace's key"),
    (424, {"detail": "Database not connected: refused"}, "error 424: Database not connected"),
    (500, "Internal Server Error", "error 500: Internal Server Error"),
    (200, {"unexpected": True}, "unexpected answer"),
])
def test_analyze_errors_are_readable(agent_env, status, body, expected):
    client, _ = _client(status, body)
    with pytest.raises(ta.TicketAgentError, match=expected):
        asyncio.run(ta.analyze({}, client))


def test_analyze_unreachable(agent_env):
    def handler(request):
        raise httpx.ConnectError("refused")
    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    with pytest.raises(ta.TicketAgentError, match="isn't reachable"):
        asyncio.run(ta.analyze({}, client))


def test_draft_and_evidence_views():
    assert ta.draft_text(RESULT) == "Check the explorer."
    assert ta.draft_text({"solution": {"draft": ""}}) == "Needs agent review"
    view = ta.evidence_view(RESULT)
    assert set(view) == {"knowledge", "ticket_solutions", "urls", "documents", "linked_not_sent"}
    assert view["knowledge"][0]["title"] == "Deposits FAQ" and view["linked_not_sent"][0]["linked"]
    assert ta.usage(RESULT) == (1200, 300)


# ── server endpoints ──

class FakeCollection:
    def __init__(self, doc=None):
        self.doc, self.inserted = doc, []

    async def find_one(self, *args, **kwargs):
        return dict(self.doc) if self.doc else None

    async def insert_one(self, doc):
        self.inserted.append(doc)


class FakeDB:
    def __init__(self, config, spam=None):
        self.bot_config = FakeCollection(config)
        self.llm_usage = FakeCollection()
        self.zendesk_spam = FakeCollection(spam)


@pytest.fixture
def zendesk(monkeypatch, agent_env):
    state = {"analyze_calls": [], "claude_calls": 0}

    async def ticket_request(instance_id, ticket_id, note=None):
        return dict(TICKET)

    async def history(instance_id, ticket_id):
        return [dict(c) for c in HISTORY]

    async def linked(instance_id, ticket_id):
        return ["s1"]

    async def analyze(payload, client=None, key=""):
        state["analyze_calls"].append(payload)
        await asyncio.sleep(0.01)
        return RESULT

    async def call_claude(*args, **kwargs):
        state["claude_calls"] += 1
        return "built-in answer"

    async def evidence(*args, **kwargs):
        return {**{g: {"context": "", "entries": [], "candidates": 0} for g in server.KB_DRAFT_GROUPS},
                "linked_not_sent": []}

    monkeypatch.setattr(server, "_zendesk_ticket_request", ticket_request)
    monkeypatch.setattr(server, "_zendesk_ticket_history", history)
    monkeypatch.setattr(server, "_zendesk_linked_source_ids", linked)
    monkeypatch.setattr(server, "_zendesk_draft_evidence", evidence)
    monkeypatch.setattr(server, "call_claude", call_claude)
    monkeypatch.setattr(ta, "analyze", analyze)
    monkeypatch.setattr(server, "_ticket_agent_cache", ta.AnalysisCache())

    def use(config, spam=None):
        state["db"] = FakeDB(config, spam)
        monkeypatch.setattr(server, "db", state["db"])
        return state
    return use


def test_summary_and_draft_share_one_agent_run(zendesk):
    state = zendesk({"instance_id": "inst", "zendesk_ticket_engine": "external", "model": "claude-opus-5-5",
                     "api_key": "sk-inst", "persona": "P"})

    async def main():
        return await asyncio.gather(server.zendesk_ticket_summary(42, instance_id="inst"),
                                    server.zendesk_draft_note(42, instance_id="inst"))

    summary, draft = asyncio.run(main())
    assert summary.pop("analyzed_at")  # spec 056: when the analysis was made
    assert summary == {"summary": "The customer is missing a deposit.", "partial": False, "solution": "",
                       "requester_comment_id": 1, "engine": "external"}
    assert draft["draft"] == "Check the explorer." and draft["engine"] == "external"
    assert draft["status"] == "supported" and draft["evidence"]["knowledge"][0]["title"] == "Deposits FAQ"
    assert len(state["analyze_calls"]) == 1 and state["claude_calls"] == 0
    payload = state["analyze_calls"][0]
    assert payload["model"] == "claude-opus-5-5" and payload["api_key"] == "sk-inst"
    assert payload["linked_source_ids"] == ["s1"] and payload["persona"] == "P" and "spam" not in payload
    usage = state["db"].llm_usage.inserted
    assert len(usage) == 1 and usage[0]["platform"] == "zendesk"
    assert (usage[0]["input_tokens"], usage[0]["output_tokens"]) == (1200, 300)
    # API key activity: the workspace key that paid (fingerprint only) and the work done.
    import key_usage
    assert (usage[0]["key_source"], usage[0]["key_id"], usage[0]["task"], usage[0]["ref"]) == \
        ("workspace", key_usage.key_id("sk-inst"), "ticket_agent", "42")
    assert "sk-inst" not in str(usage[0])


def test_solved_ticket_summary_has_no_solution_line(zendesk, monkeypatch):
    zendesk({"instance_id": "inst", "zendesk_ticket_engine": "external"})

    async def solved(instance_id, ticket_id, note=None):
        return {**TICKET, "status": "solved"}
    monkeypatch.setattr(server, "_zendesk_ticket_request", solved)
    result = asyncio.run(server.zendesk_ticket_summary(42, instance_id="inst"))
    assert result["solution"] == "" and result["engine"] == "external"


def test_agent_is_used_even_when_the_workspace_chose_builtin(zendesk):
    # Spec 032: with an agent on the server, Zendesk never uses the built-in analysis.
    state = zendesk({"instance_id": "inst", "zendesk_ticket_engine": "builtin"})
    summary = asyncio.run(server.zendesk_ticket_summary(42, instance_id="inst"))
    draft = asyncio.run(server.zendesk_draft_note(42, instance_id="inst"))
    assert summary["engine"] == draft["engine"] == "external"
    assert len(state["analyze_calls"]) == 1 and state["claude_calls"] == 0


def test_builtin_only_when_the_server_has_no_agent(zendesk, monkeypatch):
    state = zendesk({"instance_id": "inst", "zendesk_ticket_engine": "external"})
    monkeypatch.delenv("TICKET_AGENT_URL")
    asyncio.run(server.zendesk_ticket_summary(42, instance_id="inst"))
    assert state["analyze_calls"] == [] and state["claude_calls"] == 1


def test_zendesk_key_pays_for_the_agent_and_failures_are_logged(zendesk, monkeypatch):
    import key_usage
    zd_key = "sk-ant-zendesk-key-000000000ZDK1"
    state = zendesk({"instance_id": "inst", "api_key": "sk-ant-workspace-000000WSP2", "zendesk_api_key": zd_key})
    asyncio.run(server.zendesk_ticket_summary(42, instance_id="inst"))
    assert state["analyze_calls"][0]["api_key"] == zd_key
    row = state["db"].llm_usage.inserted[-1]
    assert (row["key_source"], row["key_id"], row["success"]) == ("zendesk", key_usage.key_id(zd_key), True)

    async def broken(payload, key=""):
        raise ta.TicketAgentError("Ticket Analysis Agent isn't reachable: ConnectError.")
    monkeypatch.setattr(ta, "analyze", broken)
    monkeypatch.setattr(server, "_ticket_agent_cache", ta.AnalysisCache())
    with pytest.raises(server.HTTPException):
        asyncio.run(server.zendesk_draft_note(42, instance_id="inst"))
    failed = state["db"].llm_usage.inserted[-1]
    assert (failed["task"], failed["success"], failed["key_source"]) == ("ticket_agent", False, "zendesk")
    assert server._ticket_agent_errors["inst"]["error"].startswith("Ticket Analysis Agent isn't reachable")
    assert zd_key not in str(state["db"].llm_usage.inserted)


def test_agent_failure_is_a_502_with_its_message(zendesk, monkeypatch):
    zendesk({"instance_id": "inst", "zendesk_ticket_engine": "external"})

    async def down(payload, client=None, key=""):
        raise ta.TicketAgentError("Ticket Analysis Agent isn't reachable: ConnectError.")
    monkeypatch.setattr(ta, "analyze", down)
    with pytest.raises(HTTPException) as e:
        asyncio.run(server.zendesk_draft_note(42, instance_id="inst"))
    assert e.value.status_code == 502 and "isn't reachable" in e.value.detail


def test_bot_config_validates_engine(zendesk, monkeypatch):
    zendesk({"instance_id": "inst"})
    with pytest.raises(HTTPException) as e:
        asyncio.run(server.update_bot_config(server.BotConfigUpdate(zendesk_ticket_engine="other"), instance_id="inst"))
    assert e.value.status_code == 400
    monkeypatch.delenv("TICKET_AGENT_URL")
    with pytest.raises(HTTPException) as e:
        asyncio.run(server.update_bot_config(server.BotConfigUpdate(zendesk_ticket_engine="external"), instance_id="inst"))
    assert "isn't configured" in e.value.detail


def test_bot_config_reports_availability(zendesk, monkeypatch):
    zendesk(None)
    assert asyncio.run(server.get_bot_config(instance_id="inst")) == {"ticket_agent_available": True}
    zendesk({"instance_id": "inst", "api_key": "sk"})
    monkeypatch.delenv("TICKET_AGENT_URL")
    config = asyncio.run(server.get_bot_config(instance_id="inst"))
    assert config["ticket_agent_available"] is False and "api_key" not in config


def test_suspected_spam_is_sent_to_the_agent(zendesk):
    state = zendesk({"instance_id": "inst", "zendesk_ticket_engine": "external"},
                    spam={"_id": "inst:42", "ticket_id": 42, "verdict": "suspected", "reason": "SEO link offer"})
    asyncio.run(server.zendesk_ticket_summary(42, instance_id="inst"))
    assert state["analyze_calls"][0]["spam"] == {"state": "suspected", "reason": "SEO link offer"}


def test_not_spam_decision_is_not_sent(zendesk):
    state = zendesk({"instance_id": "inst", "zendesk_ticket_engine": "external"},
                    spam={"_id": "inst:42", "ticket_id": 42, "verdict": "suspected", "decision": "not_spam"})
    asyncio.run(server.zendesk_ticket_summary(42, instance_id="inst"))
    assert "spam" not in state["analyze_calls"][0]
