"""Spec 048: approved third-party references. No server, database, Zendesk or network:
    cd backend && python -m pytest tests/test_third_party_policy_unit.py -q"""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
for k, v in {"MONGO_URL": "mongodb://127.0.0.1:9/none", "DB_NAME": "none", "JWT_SECRET": "x",
             "ADMIN_EMAIL": "a@example.com", "ADMIN_PASSWORD": "x", "APP_MODE": "api"}.items():
    os.environ.setdefault(k, v)
import server  # noqa: E402
import third_party_policy  # noqa: E402
import ticket_agent_connection as ta  # noqa: E402

HEADING = "THIRD-PARTY REFERENCES — APPROVED LIST ONLY"
APPROVED = "Approved third parties: GridScan"


def test_rule_names_where_the_approved_list_is_and_defaults_to_none():
    rule = third_party_policy.rule("ADDITIONAL INSTRUCTIONS")
    assert rule.startswith(HEADING)
    assert "only if the ADDITIONAL INSTRUCTIONS approve it by name" in rule
    assert "If they approve none, name none." in rule
    assert "does not approve them" in rule          # the knowledge base doesn't count as approval
    assert "link" in rule


def test_chat_prompt_always_has_the_rule_before_the_instructions():
    no_list = server.build_system_prompt({"name": "Bot", "persona": "P"}, "kb text")
    assert HEADING in no_list                        # applies even with no custom instructions
    with_list = server.build_system_prompt({"name": "Bot", "persona": "P", "custom_instructions": APPROVED})
    assert with_list.index(HEADING) < with_list.index("ADDITIONAL INSTRUCTIONS:\n" + APPROVED)


def test_zendesk_draft_and_reply_prompts_have_the_rule_and_the_list():
    config = {"zendesk_custom_instructions": APPROVED}
    draft = server._zendesk_bot_settings_prompt(config, "draft")
    reply = server._zendesk_reply_settings_prompt(config)
    for prompt in (draft, reply):
        assert HEADING in prompt and APPROVED in prompt
        assert prompt.index(HEADING) < prompt.index(APPROVED)


def test_zendesk_prompts_have_the_rule_with_no_settings_at_all():
    assert HEADING in server._zendesk_bot_settings_prompt({}, "draft")
    assert HEADING in server._zendesk_bot_settings_prompt({}, "summary")
    assert HEADING in server._zendesk_reply_settings_prompt({})


def test_summary_sees_the_list_but_not_as_its_own_rules():
    config = {"zendesk_custom_instructions": APPROVED, "zendesk_summary_instructions": "Summary rules"}
    summary = server._zendesk_bot_settings_prompt(config, "summary")
    assert "(for the approved third parties only):\n" + APPROVED in summary
    assert "Summary rules" in summary


def test_ticket_agent_payload_carries_the_rule_ahead_of_the_list():
    payload = ta.build_payload("inst", {"id": 1}, [], {"zendesk_custom_instructions": APPROVED}, [], "", None)
    text = payload["custom_instructions"]
    assert text.startswith(HEADING) and text.endswith("Workspace rules:\n" + APPROVED)
    empty = ta.build_payload("inst", {"id": 1}, [], {}, [], "", None)["custom_instructions"]
    assert empty.startswith(HEADING) and "Workspace rules:" not in empty


def test_project_components_are_not_third_parties():
    """Spec 049: components listed in the instructions (e.g. cardano-node, cardano-db-sync) are named freely."""
    rule = third_party_policy.rule("ADDITIONAL INSTRUCTIONS")
    assert "Project components are NOT third parties" in rule
    assert "as listed in the ADDITIONAL INSTRUCTIONS" in rule
    assert '"Project components: X, Y"' in rule
    assert "never describe them as third parties" in rule
    assert "resembles the project's name does not by itself" in rule   # e.g. a third-party explorer named after the chain
    assert "its concepts" in rule and "are never third parties" in rule
    # the components clause comes before the approved-list clause
    assert rule.index("Project components are NOT") < rule.index("Name, recommend or link a third party only")
