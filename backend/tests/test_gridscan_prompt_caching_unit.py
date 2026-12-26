"""Spec 059: the GridScan agent caches its prompt; BridgeBot prices cache reads and writes. No server,
database or network:  cd backend && python -m pytest tests/test_gridscan_prompt_caching_unit.py -q"""
import asyncio
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
for k, v in {"MONGO_URL": "mongodb://127.0.0.1:9/none", "DB_NAME": "none", "JWT_SECRET": "x",
             "ADMIN_EMAIL": "a@example.com", "ADMIN_PASSWORD": "x", "APP_MODE": "api"}.items():
    os.environ.setdefault(k, v)
import key_usage  # noqa: E402
import server  # noqa: E402


def test_cache_reads_and_writes_are_priced_at_their_rates():
    # A typical Sonnet 5.5 lookup, measured: 64,315 input tokens, 61,393 read from cache, 2,065 written.
    plain = key_usage.estimate_cost("claude-sonnet-5-5", 64315, 276)
    cached = key_usage.estimate_cost("claude-sonnet-5-5", 64315, 276, 61393, 2065)
    assert plain == round((64315 * 2 + 276 * 10) / 1e6, 6)
    assert cached == round(((857 + 61393 * 0.05 + 2065 * 1.25) * 2 + 276 * 10) / 1e6, 6)
    assert cached < plain * 0.15
    # Haiku 5.5 reads at 0.1 of its input price; no cache fields, no change.
    assert key_usage.estimate_cost("claude-haiku-5-5", 1000, 0, 1000, 0) == round(1000 * 0.1 * 0.10 / 1e6, 6)
    assert key_usage.estimate_cost("claude-opus-5-5", 100, 10) == round((100 * 4 + 10 * 20) / 1e6, 6)
    assert key_usage.estimate_cost("unknown-model", 1, 1, 1, 0) is None


def test_activity_rows_use_the_cache_fields():
    row = {"model_used": "claude-sonnet-5-5", "input_tokens": 64315, "output_tokens": 276,
           "cache_read_tokens": 61393, "cache_write_tokens": 2065, "success": True}
    assert key_usage.activity_row(row, {})["cost"] == key_usage.estimate_cost("claude-sonnet-5-5", 64315, 276, 61393, 2065)
    old = {k: v for k, v in row.items() if not k.startswith("cache_")}
    assert key_usage.activity_row(old, {})["cost"] == key_usage.estimate_cost("claude-sonnet-5-5", 64315, 276)
    assert "cache_read_tokens" in server._USAGE_FIELDS and "cache_write_tokens" in server._USAGE_FIELDS


def test_lookup_usage_is_logged_with_its_cache_tokens(monkeypatch):
    rows = []

    class Usage:
        async def insert_one(self, doc):
            rows.append(doc)

    async def chat(message, session, **kw):
        return {"ok": True, "model": "claude-sonnet-5-5", "tool_calls": [{}],
                "tokens_used": {"input": 64315, "output": 276, "cache_read": 61393, "cache_write": 2065}}
    monkeypatch.setattr(server.agentconn, "chat", chat)
    monkeypatch.setattr(server.db, "llm_usage", Usage(), raising=False)
    asyncio.run(server._agent_chat("inst", {}, "q", "s", "web"))
    assert rows[0]["input_tokens"] == 64315 and rows[0]["cache_read_tokens"] == 61393
    assert rows[0]["cache_write_tokens"] == 2065 and rows[0]["task"] == "gridscan_lookup"

    async def chat_plain(message, session, **kw):
        return {"ok": True, "model": "claude-sonnet-5-5", "tool_calls": [], "tokens_used": {"input": 10, "output": 1}}
    monkeypatch.setattr(server.agentconn, "chat", chat_plain)
    asyncio.run(server._agent_chat("inst", {}, "q", "s", "web"))
    assert "cache_read_tokens" not in rows[1]          # an older agent without caching: rows as before


def test_haiku_price_tier_goes_by_the_largest_single_request():
    # The live 3-round lookup: 102,594 input tokens in all, 94,260 from cache, no round over ~37,000.
    per_request = key_usage.estimate_cost("claude-haiku-5-5", 102594, 2000, 94260, 0, largest_prompt=37000)
    summed = key_usage.estimate_cost("claude-haiku-5-5", 102594, 2000, 94260, 0)
    assert per_request == round(((8334 + 94260 * 0.1) * 0.10 + 2000 * 0.50) / 1e6, 6)
    assert summed == round(((8334 + 94260 * 0.1) * 0.50 + 2000 * 2.50) / 1e6, 6)   # old rows: as before
    assert per_request < summed / 4
    # A single request over 100,000 tokens is still on the long-prompt tier.
    assert key_usage.estimate_cost("claude-haiku-5-5", 120000, 0, largest_prompt=120000) == round(120000 * 0.50 / 1e6, 6)
    row = {"model_used": "claude-haiku-5-5", "input_tokens": 102594, "output_tokens": 2000,
           "cache_read_tokens": 94260, "largest_prompt_tokens": 37000, "success": True}
    assert key_usage.activity_row(row, {})["cost"] == per_request
    assert "largest_prompt_tokens" in server._USAGE_FIELDS


def test_lookup_usage_logs_the_largest_request(monkeypatch):
    rows = []

    class Usage:
        async def insert_one(self, doc):
            rows.append(doc)

    async def chat(message, session, **kw):
        return {"ok": True, "model": "claude-haiku-5-5", "tool_calls": [{}],
                "tokens_used": {"input": 102594, "output": 2000, "cache_read": 94260, "cache_write": 0,
                                "largest_prompt": 37000}}
    monkeypatch.setattr(server.agentconn, "chat", chat)
    monkeypatch.setattr(server.db, "llm_usage", Usage(), raising=False)
    asyncio.run(server._agent_chat("inst", {}, "q", "s", "web"))
    assert rows[0]["largest_prompt_tokens"] == 37000
