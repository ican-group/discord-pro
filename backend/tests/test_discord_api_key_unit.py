"""Discord's own Anthropic key (spec 031): used for Discord replies and drafts, logged in API key
activity, and never returned or stored in clear."""
import key_usage as ku

DISCORD_KEY = "sk-ant-discord-key-0000000000DSC1"
WORKSPACE_KEY = "sk-ant-workspace-key-000000000WSP2"
SERVER_KEY = "sk-ant-server-key-00000000000SRV3"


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
    assert none["replies"]["source"] == "workspace" and none["drafts"]["source"] == "workspace"
    assert DISCORD_KEY not in str(own) and WORKSPACE_KEY not in str(none)


def test_labels_and_overview_include_discord_keys(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", SERVER_KEY)
    discord = [{"instance_id": "a", "discord_api_key": DISCORD_KEY, "discord_api_key_label": "Discord acct"}]
    assert ku.labels_for([], discord)[ku.key_id(DISCORD_KEY)] == "Discord acct"
    keys = ku.keys_overview([{"instance_id": "a"}], {"a": "Midnight"}, [], discord)
    assert [k["source"] for k in keys] == ["server", "discord"]
    assert keys[1]["workspaces"] == [{"id": "a", "name": "Midnight", "own_key": True, "discord": True}]
    assert ku.work_label({"task": "discord_draft", "ref": "#support"}) == "Discord Drafts agent draft (#support)"
