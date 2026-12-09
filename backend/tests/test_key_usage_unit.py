"""API key activity (key_usage): key fingerprints, work labels, cost estimates, totals, key overview."""
from datetime import datetime, timedelta, timezone

import key_usage as ku

SERVER = "sk-ant-server-key-0000000000SRV1"
OWN = "sk-ant-own-key-11111111111111OWN2"


def test_key_fields_never_store_the_key(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", SERVER)
    own = ku.key_fields(OWN)
    assert own == {"key_source": "workspace", "key_id": ku.key_id(OWN), "key_last4": "OWN2"}
    assert OWN not in str(own) and len(own["key_id"]) == 12
    assert ku.key_fields(None) == {"key_source": "server", "key_id": ku.key_id(SERVER), "key_last4": "SRV1"}
    assert ku.key_fields("") ["key_source"] == "server"


def test_cost_estimates_use_model_prices():
    assert ku.estimate_cost("claude-sonnet-5-5", 1_000_000, 100_000) == 3.0     # 2.00 + 1.00
    assert ku.estimate_cost("claude-opus-5-5", 10_000, 1_000) == 0.06           # 0.04 + 0.02
    assert ku.estimate_cost("claude-haiku-5-5", 100_000, 0) == 0.01             # short-prompt rate
    assert ku.estimate_cost("claude-haiku-5-5", 200_000, 0) == 0.1              # long-prompt rate
    assert ku.estimate_cost("some-unknown-model", 10, 10) is None


def test_work_labels_from_task_or_older_rows():
    assert ku.work_label({"task": "ticket_agent", "ref": "9588"}) == "ZD agent ticket analysis, ticket #9588"
    assert ku.work_label({"task": "zendesk_spam_check", "ref": "12"}) == "Zendesk spam check (12 tickets)"
    assert ku.work_label({"task": "discord_reply", "ref": "DM"}) == "Discord reply (DM)"
    # Logged before tasks were recorded: worked out from the session id or platform.
    assert ku.task_of({"session_id": "ticket-agent-abc", "platform": "zendesk"}) == "ticket_agent"
    assert ku.task_of({"session_id": "zendesk-summary-x", "platform": "zendesk"}) == "zendesk_summary"
    assert ku.task_of({"session_id": "zendesk-x", "platform": "zendesk"}) == "zendesk_draft"
    assert ku.task_of({"session_id": "s1", "platform": "web"}) == "web_chat"


def test_activity_rows_and_totals():
    now = datetime(2026, 12, 9, 12, tzinfo=timezone.utc)
    raw = [
        {"timestamp": (now - timedelta(hours=1)).isoformat(), "model_used": "claude-sonnet-5-5", "success": True,
         "input_tokens": 1_000_000, "output_tokens": 0, "key_id": ku.key_id(OWN), "key_last4": "OWN2",
         "key_source": "workspace", "task": "web_chat"},
        {"timestamp": (now - timedelta(days=3)).isoformat(), "model_used": "claude-opus-5-5", "success": True,
         "input_tokens": 0, "output_tokens": 1_000_000, "task": "zendesk_draft", "ref": "7"},
        {"timestamp": (now - timedelta(days=20)).isoformat(), "model_used": "mystery", "success": True,
         "input_tokens": 5, "output_tokens": 5},
        {"timestamp": (now - timedelta(days=2)).isoformat(), "model_used": "claude-haiku-5-5", "success": False,
         "input_tokens": 0, "output_tokens": 0, "error_type": "rate_limit"},
    ]
    rows = [ku.activity_row(r, {ku.key_id(OWN): "Nassau account"}) for r in raw]
    assert rows[0]["key_label"] == "Nassau account" and rows[0]["cost"] == 2.0
    assert rows[1]["key_label"] is None and rows[1]["work"] == "Zendesk suggested reply, ticket #7"
    assert rows[3]["cost"] == 0.0 and rows[3]["success"] is False
    t = ku.totals(rows, now)
    assert t["today"]["requests"] == 1 and t["today"]["cost"] == 2.0
    assert t["days_7"]["requests"] == 3 and t["days_7"]["cost"] == 22.0
    assert t["days_30"]["requests"] == 4 and t["days_30"]["unpriced"] == 1


def test_workspace_key_and_overview(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", SERVER)
    monkeypatch.setenv("ANTHROPIC_API_KEY_LABEL", "Platform account")
    assert ku.workspace_key({}) == {"source": "server", "key_id": ku.key_id(SERVER), "last4": "SRV1",
                                    "label": "Platform account", "set": True}
    assert ku.workspace_key({"api_key": OWN, "api_key_label": "Nassau"})["label"] == "Nassau"
    configs = [{"instance_id": "a", "api_key": OWN, "api_key_label": "Nassau"}, {"instance_id": "b"}]
    now = datetime.now(timezone.utc).isoformat()
    activity = [{"timestamp": now, "key_id": ku.key_id(OWN), "input_tokens": 10, "output_tokens": 0, "cost": 0.5}]
    keys = ku.keys_overview(configs, {"a": "Midnight", "b": "Other"}, activity)
    assert [k["label"] for k in keys] == ["Platform account", "Nassau"]
    assert keys[0]["workspaces"] == [{"id": "b", "name": "Other", "own_key": False}]
    assert keys[1]["workspaces"] == [{"id": "a", "name": "Midnight", "own_key": True}]
    assert keys[1]["usage"]["requests"] == 1 and keys[1]["usage"]["cost"] == 0.5
    assert all(OWN not in str(k) and SERVER not in str(k) for k in keys)
