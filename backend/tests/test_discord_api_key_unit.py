"""Discord's own Anthropic key (spec 031): used for Discord replies and sent to the Drafts agent,
logged in API key activity, and never returned or stored in clear."""
import asyncio
from datetime import datetime, timezone
from types import SimpleNamespace

import discord_draft_agent_connection as da
import key_usage as ku

DISCORD_KEY = "sk-ant-discord-key-0000000000DSC1"
WORKSPACE_KEY = "sk-ant-workspace-key-000000000WSP2"
SERVER_KEY = "sk-ant-server-key-00000000000SRV3"


class FakeChannel:
    def __init__(self):
        self.id, self.name = 55, "support"

    def history(self, limit, before):
        async def gen():
            if False:
                yield None
        return gen()


def trigger():
    author = SimpleNamespace(id=7, display_name="Member", name="member", bot=False, roles=[])
    return SimpleNamespace(id=99, channel=FakeChannel(), guild=SimpleNamespace(id=1), author=author,
                           content="Where are my tokens?", created_at=datetime(2026, 12, 9, tzinfo=timezone.utc),
                           reference=None)


def test_key_fields_and_discord_keys_in_use(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", SERVER_KEY)
    assert ku.key_fields(DISCORD_KEY, "discord") == {"key_source": "discord", "key_id": ku.key_id(DISCORD_KEY),
                                                      "key_last4": "DSC1"}
    assert ku.key_fields(None, "discord")["key_source"] == "server"       # no Discord key: falls back
    assert ku.key_fields(None, "agent_own") == {"key_source": "agent_own", "key_id": None, "key_last4": None}
    own = ku.discord_keys_in_use({"discord_api_key": DISCORD_KEY, "discord_api_key_label": "Discord acct"},
                                 {"api_key": WORKSPACE_KEY})
    assert own["discord_key_set"] and own["replies"]["label"] == own["drafts"]["label"] == "Discord acct"
    none = ku.discord_keys_in_use({}, {"api_key": WORKSPACE_KEY})
    assert none["replies"]["source"] == "workspace" and none["drafts"]["source"] == "agent_own"
    assert DISCORD_KEY not in str(own) and WORKSPACE_KEY not in str(none)


def test_labels_and_overview_include_discord_keys(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", SERVER_KEY)
    discord = [{"instance_id": "a", "discord_api_key": DISCORD_KEY, "discord_api_key_label": "Discord acct"}]
    assert ku.labels_for([], discord)[ku.key_id(DISCORD_KEY)] == "Discord acct"
    keys = ku.keys_overview([{"instance_id": "a"}], {"a": "Midnight"}, [], discord)
    assert [k["source"] for k in keys] == ["server", "discord"]
    assert keys[1]["workspaces"] == [{"id": "a", "name": "Midnight", "own_key": True, "discord": True}]
    assert ku.work_label({"task": "discord_draft", "ref": "#support"}) == "Discord Drafts agent draft (#support)"


def test_payload_carries_the_discord_key_only_when_set():
    with_key = asyncio.run(da.build_payload("inst", trigger(), api_key=DISCORD_KEY))
    assert with_key["api_key"] == DISCORD_KEY
    assert "api_key" not in asyncio.run(da.build_payload("inst", trigger()))
    assert da.discord_api_key({"discord_api_key": "  " + DISCORD_KEY + " "}) == DISCORD_KEY


def test_dispatcher_sends_the_key_and_reports_failures(monkeypatch):
    sent, results, errors = [], [], []

    async def fake_draft(payload, model=None, client=None):
        sent.append(payload)
        if payload.get("model") == "fail":
            raise da.DraftAgentError("Discord Draft Agent isn't reachable: ConnectError.")
        return {"status": "draft", "run_id": "r1"}
    monkeypatch.setattr(da, "draft", fake_draft)

    async def on_result(result, trig):
        results.append(result)

    async def on_error(message, trig):
        errors.append(message)

    async def main():
        d = da.DraftDispatcher(debounce=0)
        await d.submit(trigger(), "inst", {"discord_api_key": DISCORD_KEY}, on_result, on_error=on_error)
        t = trigger()
        t.author = SimpleNamespace(**{**vars(t.author), "id": 8})
        await d.submit(t, "inst", {"draft_agent_model": "fail"}, on_result, on_error=on_error)
    asyncio.run(main())
    assert sent[0]["api_key"] == DISCORD_KEY and "api_key" not in sent[1]
    assert results == [{"status": "draft", "run_id": "r1"}]
    assert errors == ["Discord Draft Agent isn't reachable: ConnectError."]


def test_draft_usage_row_records_the_discord_key(monkeypatch):
    import server
    rows = []

    async def log(*args, **kwargs):
        rows.append((args, kwargs))
    monkeypatch.setattr(server, "_log_llm_usage", log)
    cfg = {"discord_api_key": DISCORD_KEY}
    asyncio.run(server._log_draft_agent_usage("inst", cfg, trigger(),
                                              result={"model": "claude-sonnet-5-5", "run_id": "r1",
                                                      "usage": {"input_tokens": 900, "output_tokens": 120}}))
    asyncio.run(server._log_draft_agent_usage("inst", {}, trigger(), error="agent down"))
    (ok_args, ok_kw), (fail_args, fail_kw) = rows
    assert ok_args[1] == "discord-draft-r1" and ok_args[5] is True and ok_args[9:11] == (900, 120)
    assert (ok_kw["key_source"], ok_kw["key_id"], ok_kw["task"], ok_kw["ref"]) == \
        ("discord", ku.key_id(DISCORD_KEY), "discord_draft", "#support")
    assert fail_args[5] is False and fail_kw["key_source"] == "agent_own"
    assert server._draft_agent_errors["inst"]["error"] == "agent down"
    assert DISCORD_KEY not in str(rows)
