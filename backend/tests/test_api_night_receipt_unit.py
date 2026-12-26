"""Spec 060: on the external API, a question whether an address received NIGHT also gets the code-read NIGHT
receipt check (no model) as authoritative lookup data, so the answer gives the exact amount, date and tx."""
import asyncio
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
for k, v in {"MONGO_URL": "mongodb://127.0.0.1:9/none", "DB_NAME": "none", "JWT_SECRET": "x",
             "ADMIN_EMAIL": "a@example.com", "ADMIN_PASSWORD": "x", "APP_MODE": "api"}.items():
    os.environ.setdefault(k, v)
import redemption_check as rc  # noqa: E402

BASE = "addr1qx2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzer3n0d3vllmyqwsx5wktcd8cc3sq835lu7drv2xwl2wywfgse35a3x"
SCRIPT = "addr1z8phkx6acpnf78fuvxn0mkew3l0fd058hzquvz7w36x4gten0d3vllmyqwsx5wktcd8cc3sq835lu7drv2xwl2wywfgs9yc0hh"
TX = "b" * 64


def test_question_detection():
    for q in (f"Has {BASE} received any NIGHT recently?", f"did {BASE} get its night payout",
              f"When did NIGHT arrive at {BASE}?", f"show NIGHT receipts for {BASE}", f"was NIGHT sent to {BASE}"):
        assert rc.asks_night_received(q) == BASE, q
    for q in (f"What is the ADA balance of {BASE}?",                    # no NIGHT
              f"Does {BASE} have NIGHT to redeem?",                     # redemption, not receipt
              "Has my address received NIGHT?",                          # no address
              f"Did {BASE} or {SCRIPT} receive NIGHT?", ""):            # two addresses
        assert rc.asks_night_received(q) is None, q


def test_fact_block():
    got = rc.night_receipt_fact({"ok": True, "night": {"received": True, "amount": "3,679.953218 NIGHT",
                                 "date": "2026-08-08 14:57 UTC", "tx": TX, "receipts": 2}}, "now")
    assert got.startswith("VERIFIED NIGHT RECEIPT CHECK") and "authoritative" in got
    assert "3,679.953218 NIGHT on 2026-08-08 14:57 UTC in transaction " + TX in got and ": 2." in got
    assert "newest 20 transactions" in got                                   # utxos unknown: the window
    few = rc.night_receipt_fact({"ok": True, "utxos": {"a": 1, "b": 1}, "night": {"received": False}}, "now")
    assert "none in all 2 of its transactions" in few and "newest 20" not in few
    assert "none in its newest 20" in rc.night_receipt_fact({"ok": True, "night": {"received": False}}, "now")
    assert "never been used" in rc.night_receipt_fact({"ok": True, "night": {"received": False, "no_history": True}}, "now")
    assert rc.night_receipt_fact({"ok": False, "error": "GridScan is busy"}, "now") == ""
    out = rc.night_receipt_fact({"ok": True, "night": {"received": False, "sent": {
        "amount": "5.000000 NIGHT", "date": "2026-10-22 10:48 UTC", "tx": TX}}}, "now")
    assert "Latest NIGHT sent out from this address: 5.000000 NIGHT on 2026-10-22 10:48 UTC in transaction " + TX in out
    assert "sent out from this address: none" in rc.night_receipt_fact({"ok": True, "night": {"received": False}}, "now")


def _utxo(address, night):
    return {"address": address, "amount": [{"unit": "lovelace", "quantity": "1000000"}]
            + ([{"unit": rc.NIGHT_UNIT, "quantity": str(night)}] if night else [])}


def test_night_receipt_finds_the_latest_send_net_of_change():
    other = SCRIPT
    txs = {"1" * 64: ({"inputs": [_utxo(other, 9)], "outputs": [_utxo(BASE, 9)]}, 100),           # received 9
           "2" * 64: ({"inputs": [_utxo(BASE, 9)], "outputs": [_utxo(other, 4), _utxo(BASE, 5)]}, 200),  # sent 4
           "3" * 64: ({"inputs": [_utxo(BASE, 5)], "outputs": [_utxo(BASE, 5)]}, 300)}           # moved to itself

    async def tools(tool, args):
        if tool == rc.ADDRESS_TXS_TOOL:
            return {"ok": True, "data": {"status_code": 200, "data": [
                {"tx_hash": h, "block_time": t} for h, (_, t) in sorted(txs.items(), key=lambda x: -x[1][1])]}}
        return {"ok": True, "data": {"status_code": 200, "data": txs[args["hash"]][0]}}
    r = asyncio.run(rc.night_receipt(tools, BASE))
    assert r["ok"] and r["night"]["sent"]["tx"] == "2" * 64 and r["night"]["sent"]["amount"] == "0.000004 NIGHT"
    assert r["night"]["tx"] == "3" * 64 and r["night"]["receipts"] == 3      # change back to itself counts


def _run_chat(monkeypatch, message, lookups_on=True, receipt=None):
    import server
    seen = {}

    class _Coll:
        async def find_one(self, *a, **k):
            return {"api_lookups_enabled": lookups_on, "model": "claude-haiku-5-5"}
    monkeypatch.setattr(server, "db", type("DB", (), {"bot_config": _Coll()})())

    async def search(*a, **k):
        return ""

    async def lookup(*a, **k):
        return {"context": "AGENT LOOKUP", "reply": None, "hint": ""}

    async def tone(*a, **k):
        return ""

    async def claude(sid, msg, system_prompt, **k):
        seen["prompt"] = system_prompt
        return "answer"

    async def save(*a, **k):
        return None

    async def receipt_check(tools, address):
        seen["address"] = address
        return receipt or {"ok": True, "night": {"received": True, "amount": "1.000000 NIGHT",
                                                 "date": "2026-08-08 14:57 UTC", "tx": TX, "receipts": 1}}
    monkeypatch.setattr(server, "search_knowledge", search)
    monkeypatch.setattr(server, "_api_lookup_context", lookup)
    monkeypatch.setattr(server, "get_tone_examples_text", tone)
    monkeypatch.setattr(server, "call_claude", claude)
    monkeypatch.setattr(server, "save_conversation", save)
    monkeypatch.setattr(server, "_redemption_tools", lambda inst: (lambda *a: None))
    monkeypatch.setattr(server.redemption, "night_receipt", receipt_check)
    r = asyncio.run(server.external_chat(server.ExternalChatRequest(message=message, session_id="s"),
                                         key_ctx={"instance_id": "i", "key_id": "k"}))
    assert r["reply"] == "answer"
    return seen


def test_api_adds_the_verified_receipt_for_a_night_question(monkeypatch):
    seen = _run_chat(monkeypatch, f"Has {BASE} received any NIGHT recently?")
    assert seen["address"] == BASE
    assert "AGENT LOOKUP" in seen["prompt"] and "VERIFIED NIGHT RECEIPT CHECK" in seen["prompt"] and TX in seen["prompt"]


def test_api_leaves_other_questions_and_failed_checks_alone(monkeypatch):
    seen = _run_chat(monkeypatch, f"What is the ADA balance of {BASE}?")
    assert "address" not in seen and "VERIFIED NIGHT" not in seen["prompt"]
    seen = _run_chat(monkeypatch, f"Has {BASE} received any NIGHT recently?", lookups_on=False)
    assert "address" not in seen
    seen = _run_chat(monkeypatch, f"Has {BASE} received any NIGHT recently?", receipt={"ok": False, "error": "busy"})
    assert "AGENT LOOKUP" in seen["prompt"] and "VERIFIED NIGHT" not in seen["prompt"]


def _run_web(monkeypatch, message, receipt=None):
    import server
    seen = {}

    class _Coll:
        async def find_one(self, *a, **k):
            return {"api_lookups_enabled": True, "model": "claude-haiku-5-5"}
    monkeypatch.setattr(server, "db", type("DB", (), {"bot_config": _Coll()})())

    async def none(*a, **k):
        return ""

    async def lookup(*a, **k):
        return {"context": "AGENT LOOKUP", "reply": None, "hint": ""}

    async def claude(sid, msg, system_prompt, **k):
        seen["prompt"] = system_prompt
        return "**answer**"

    async def receipt_check(tools, address):
        seen["address"] = address
        return receipt or {"ok": True, "night": {"received": True, "amount": "1.000000 NIGHT",
                                                 "date": "2026-08-08 14:57 UTC", "tx": TX, "receipts": 1}}
    monkeypatch.setattr(server, "search_knowledge", none)
    monkeypatch.setattr(server, "_api_lookup_context", lookup)
    monkeypatch.setattr(server, "get_tone_examples_text", none)
    monkeypatch.setattr(server, "call_claude", claude)
    monkeypatch.setattr(server, "save_conversation", none)
    monkeypatch.setattr(server, "_redemption_tools", lambda inst: (lambda *a: None))
    monkeypatch.setattr(server.redemption, "night_receipt", receipt_check)
    r = asyncio.run(server.send_chat_message(server.ChatMessage(message=message, instance_id="i", session_id="s")))
    assert r["response"] == "answer"                     # still plain text on the web
    return seen


def test_web_chat_adds_the_verified_receipt_too(monkeypatch):
    seen = _run_web(monkeypatch, f"Has {BASE} received any NIGHT recently?")
    assert seen["address"] == BASE and "VERIFIED NIGHT RECEIPT CHECK" in seen["prompt"] and TX in seen["prompt"]
    seen = _run_web(monkeypatch, f"What is the ADA balance of {BASE}?")
    assert "address" not in seen and "VERIFIED NIGHT" not in seen["prompt"]
