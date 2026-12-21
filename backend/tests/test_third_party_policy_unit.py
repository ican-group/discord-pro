"""Spec 048/050: third-party references, a do-not-mention list. No server, database, Zendesk or network:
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

HEADING = "THIRD-PARTY REFERENCES — DO-NOT-MENTION LIST"
DO_NOT_MENTION = "Do not mention: CompanyA"   # the workspace list


def test_rule_allows_everything_except_the_list():
    rule = third_party_policy.rule("ADDITIONAL INSTRUCTIONS")
    assert rule.startswith(HEADING)
    assert "You may name, recommend and link any third party" in rule
    assert "except those the ADDITIONAL INSTRUCTIONS say not to mention" in rule
    assert "If they name none, every third party is allowed." in rule
    assert "Never name, recommend or link a third party on that list, even when the knowledge base" in rule
    assert "its own software and its concepts are never third parties" in rule
    for old in ("DO_NOT_MENTION LIST ONLY", "approve it by name"):
        assert old not in rule


def test_chat_prompt_always_has_the_rule_before_the_instructions():
    no_list = server.build_system_prompt({"name": "Bot", "persona": "P"}, "kb text")
    assert HEADING in no_list                        # applies even with no custom instructions
    with_list = server.build_system_prompt({"name": "Bot", "persona": "P", "custom_instructions": DO_NOT_MENTION})
    assert with_list.index(HEADING) < with_list.index("ADDITIONAL INSTRUCTIONS:\n" + DO_NOT_MENTION)


def test_zendesk_draft_and_reply_prompts_have_the_rule_and_the_list():
    config = {"zendesk_custom_instructions": DO_NOT_MENTION}
    draft = server._zendesk_bot_settings_prompt(config, "draft")
    reply = server._zendesk_reply_settings_prompt(config)
    for prompt in (draft, reply):
        assert HEADING in prompt and DO_NOT_MENTION in prompt
        assert prompt.index(HEADING) < prompt.index(DO_NOT_MENTION)


def test_zendesk_prompts_have_the_rule_with_no_settings_at_all():
    assert HEADING in server._zendesk_bot_settings_prompt({}, "draft")
    assert HEADING in server._zendesk_bot_settings_prompt({}, "summary")
    assert HEADING in server._zendesk_reply_settings_prompt({})


def test_summary_sees_the_list_but_not_as_its_own_rules():
    config = {"zendesk_custom_instructions": DO_NOT_MENTION, "zendesk_summary_instructions": "Summary rules"}
    summary = server._zendesk_bot_settings_prompt(config, "summary")
    assert "(only for which third parties not to mention):\n" + DO_NOT_MENTION in summary
    assert "Summary rules" in summary


def test_ticket_agent_payload_carries_the_rule_ahead_of_the_list():
    payload = ta.build_payload("inst", {"id": 1}, [], {"zendesk_custom_instructions": DO_NOT_MENTION}, [], "", None)
    text = payload["custom_instructions"]
    assert text.startswith(HEADING) and text.endswith("Workspace rules:\n" + DO_NOT_MENTION)
    empty = ta.build_payload("inst", {"id": 1}, [], {}, [], "", None)["custom_instructions"]
    assert empty.startswith(HEADING) and "Workspace rules:" not in empty
