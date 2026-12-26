"""Web chat replies are plain text: Markdown from the GridScan agent's answer is removed before the reply model
sees it, and from the reply. No server, database or network:
    cd backend && python -m pytest tests/test_web_plain_text_unit.py -q"""
import asyncio
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
for k, v in {"MONGO_URL": "mongodb://127.0.0.1:9/none", "DB_NAME": "none", "JWT_SECRET": "x",
             "ADMIN_EMAIL": "a@example.com", "ADMIN_PASSWORD": "x", "APP_MODE": "api"}.items():
    os.environ.setdefault(k, v)
import server  # noqa: E402

ADDR = "addr1z9vcd07vpjluvr0v3hu8w9wvjhgrs9a2cwrtp6wn8ksrkw0yyxka4ck7xy8nu6v5n48zwjzpgm6jcqqa3rh3dasdjchq8wsj4p"


def test_bold_headings_and_inline_code_are_removed():
    f = server._web_plain_text
    assert f("Epoch is **676**. It ends **30 December 2026 at 21:44:51 UTC**.") == \
        "Epoch is 676. It ends 30 December 2026 at 21:44:51 UTC."
    assert f("## Balance\nIt holds **12 ADA** and __3 tokens__.\n- address: `" + ADDR + "`") == \
        "Balance\nIt holds 12 ADA and 3 tokens.\n- address: " + ADDR


def test_text_that_only_looks_like_markdown_stays():
    f = server._web_plain_text
    assert f("2 ** 3 ** 4 and a__b__c and snake_case_name") == "2 ** 3 ** 4 and a__b__c and snake_case_name"
    assert f("**unclosed\nacross lines**") == "**unclosed\nacross lines**"
    assert f("```\nblock\n```") == "```\nblock\n```"
    assert f("") == "" and f(None) == ""


def test_prompt_says_to_follow_the_format_silently():
    prompt = server.build_system_prompt({}, "kb", "", lookup_context="Source: x", lookup_hint="h")
    assert "never mention or comment on formatting in the reply" in prompt


def test_web_lookup_context_gets_the_agent_answer_without_markdown(monkeypatch):
    async def chat(instance_id, config, message, session, source):
        return {"ok": True, "reply": "The current epoch is **676**.\n## Ends\n`2026-12-30`",
                "tool_calls": [{"tool": "t", "endpoint": "GET /api/epochs/latest", "status_code": 200,
                                "success": True}]}

    class Log:
        async def insert_one(self, doc):
            return None
    monkeypatch.setattr(server, "_agent_chat", chat)
    monkeypatch.setattr(server.agentconn, "agent_url", lambda: "http://agent")
    monkeypatch.setattr(server, "_api_lookup_allowed", lambda i: True)
    monkeypatch.setattr(server.db, "api_lookup_log", Log(), raising=False)

    def context(source):
        out = asyncio.run(server._agent_lookup_context("inst", "current epoch?", source, "c", {"id": "a"}, None,
                                                       config={}))
        return out["context"]
    web = context("web")
    assert "The current epoch is 676.\nEnds\n2026-12-30" in web and "**" not in web
    assert "**676**" in context("discord")  # Discord shows Markdown: unchanged
