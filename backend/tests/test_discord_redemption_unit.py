"""Redemption portal checks in Discord chat (spec 036): the bot asks before checking anything, checks
an address on "yes", then offers the rest of the wallet. Spec 058: the message still gets the normal
lookup, and the check reads GridScan directly (stand-in tool calls here; no model)."""
import asyncio
import os
import sys
from types import SimpleNamespace

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
for k, v in {"MONGO_URL": "mongodb://127.0.0.1:9/none", "DB_NAME": "none", "JWT_SECRET": "x",
             "ADMIN_EMAIL": "a@example.com", "ADMIN_PASSWORD": "x", "APP_MODE": "api"}.items():
    os.environ.setdefault(k, v)
import redemption_check as rc  # noqa: E402

# CIP-19 test vectors: a base address (key payment, key stake) and its reward address.
BASE = "addr1qx2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzer3n0d3vllmyqwsx5wktcd8cc3sq835lu7drv2xwl2wywfgse35a3x"
STAKE = "stake1uyehkck0lajq8gr28t9uxnuvgcqrc6070x3k9r8048z8y5gh6ffgw"
ENTERPRISE = "addr1vx2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzers66hrl8"
SCRIPT = "addr1z8phkx6acpnf78fuvxn0mkew3l0fd058hzquvz7w36x4gten0d3vllmyqwsx5wktcd8cc3sq835lu7drv2xwl2wywfgs9yc0hh"
TX = "a" * 64
NIGHT = rc.NIGHT_UNIT


def test_addresses_and_stake_key():
    text = f"my wallet is {BASE}, also {BASE} and a typo {BASE[:-1]}x"
    assert rc.find_addresses(text) == [BASE]
    assert rc.stake_address(BASE) == STAKE
    assert rc.stake_address(ENTERPRISE) is None and rc.find_addresses(ENTERPRISE) == [ENTERPRISE]
    assert rc.payment_kind(BASE) == "wallet" and rc.payment_kind(SCRIPT) == "script"
    assert rc.wallet_offer(ENTERPRISE) is None and rc.wallet_offer(BASE)["stage"] == "wallet"


def test_yes_detection():
    for yes in ("yes", "Yes please!", "yeah", "sure", "ok", "go ahead", "y"):
        assert rc.is_yes(yes), yes
    for other in ("no", "yes but first tell me about staking rewards", "what?", ""):
        assert not rc.is_yes(other), other


def _tools(receipts=(), wallet=None, source=None, list_status=200, wallet_status=200, busy=0):
    """Stand-in GridScan direct calls. receipts: [(tx, block_time, raw NIGHT to BASE)], newest first; every
    address's transaction list holds them (other addresses get no NIGHT). source: TX's UTxOs (outputs to BASE
    added for a receipt). busy: how many first calls answer 503."""
    calls = []
    utxos = {tx: {"hash": tx, "inputs": [], "outputs": [{"address": BASE, "amount": [
        {"unit": "lovelace", "quantity": "1"}, {"unit": NIGHT, "quantity": str(raw)}]}]} for tx, _, raw in receipts}
    if source is not None:
        utxos[TX] = {**source, "outputs": source.get("outputs", utxos.get(TX, {}).get("outputs", []))}

    async def tools(tool, arguments):
        calls.append((tool, arguments))
        if len(calls) <= busy:
            return {"ok": True, "data": {"status_code": 503, "data": {"error": "busy"}}}
        if tool == rc.ACCOUNT_ADDRESSES_TOOL:
            return {"ok": True, "data": {"status_code": wallet_status,
                                         "data": [{"address": a} for a in wallet or []]}}
        if tool == rc.ADDRESS_TXS_TOOL:
            rows = [{"tx_hash": tx, "block_time": t} for tx, t, _ in receipts] if arguments["address"] == BASE else []
            return {"ok": True, "data": {"status_code": list_status, "data": rows if list_status == 200 else {}}}
        assert tool == rc.TX_UTXOS_TOOL, tool
        return {"ok": True, "data": {"status_code": 200, "data": utxos.get(arguments["hash"])}}
    return tools, calls


def test_address_check_reports_schedule_receipt_and_payout(monkeypatch):
    async def schedule(address, client=None, url=None):
        return {"ok": True, "thaws": [{"date": "2026-11-01", "amount": "1,000.000000 NIGHT", "raw": 10**9,
                                       "status": "redeemed", "tx": TX}], "error": None}
    monkeypatch.setattr(rc, "thaw_schedule", schedule)
    source = {"hash": TX, "inputs": [{"address": SCRIPT, "amount": [{"unit": NIGHT, "quantity": "1000000000"}]}]}
    older = "b" * 64
    tools, calls = _tools([(TX, 1793491200, 10**9), (older, 1790000000, 5)], source=source)
    result = asyncio.run(rc.check_address(tools, BASE))
    text = rc.address_report(result)
    assert "2026-11-01: 1,000.000000 NIGHT, redeemed" in text and "the latest NIGHT receipt" in text
    assert "Latest NIGHT receipt: 1,000.000000 NIGHT on 2026-11-01 00:00 UTC" in text
    assert result["receipt"]["night"]["receipts"] == 2
    assert "redemption payout" in text and "matches the redeemed thaw of 2026-11-01" in text
    # The list (newest first, 20), then each transaction once: the source reuses the receipt's UTxOs.
    assert calls[0] == (rc.ADDRESS_TXS_TOOL, {"address": BASE, "order": "desc", "count": 20})
    assert sorted(a["hash"] for t, a in calls[1:]) == sorted([TX, older]) and len(calls) == 3


def test_wallet_check_limits_and_reports(monkeypatch):
    async def schedule(address, client=None, url=None):
        return {"ok": True, "thaws": [], "error": None, "none_found": True}
    monkeypatch.setattr(rc, "thaw_schedule", schedule)
    others = [rc.bech32_encode("addr", bytes([0x01]) + bytes([n]) * 28 + rc._payload(BASE)[29:]) for n in range(7)]
    tools, calls = _tools(wallet=[BASE, *others, "not-an-address"])
    wallet = asyncio.run(rc.check_wallet(tools, BASE))
    assert wallet["ok"] and wallet["total"] == 7 and len(wallet["results"]) == rc.WALLET_LIMIT == 5
    assert BASE not in [r["address"] for r in wallet["results"]]
    text = rc.wallet_report(wallet)
    assert text.startswith("I checked 5 other addresses in this wallet (of 7).")
    assert "None of them has a NIGHT allocation" in text
    no_stake = asyncio.run(rc.check_wallet(tools, ENTERPRISE))
    assert not no_stake["ok"] and "no stake key" in no_stake["error"]


class Offers:
    def __init__(self):
        self.rows = {}

    async def find_one(self, q, projection=None):
        row = self.rows.get(q["_id"])
        return dict(row) if row and row["expires_at"] > q["expires_at"]["$gt"] else None

    async def replace_one(self, q, doc, upsert=False):
        self.rows[q["_id"]] = doc

    async def delete_one(self, q):
        self.rows.pop(q["_id"], None)


def _server(monkeypatch, offers):
    import server

    async def bot_config(*a, **k):
        return {}
    monkeypatch.setattr(server, "db", SimpleNamespace(discord_redemption_offers=offers,
                                                      bot_config=SimpleNamespace(find_one=bot_config)))
    return server


def test_bot_asks_first_and_checks_only_on_yes(monkeypatch):
    offers = Offers()
    server = _server(monkeypatch, offers)
    checked = []

    async def check_address(tools, address, client=None, with_source=True):
        checked.append(address)
        return {"address": address, "schedule": {"ok": True, "thaws": [], "none_found": True},
                "receipt": {"ok": True, "night": {"received": False}}}

    looked_up = []

    async def lookup(instance_id, text, *a, **k):
        looked_up.append(text)        # spec 058: the question is answered from the normal lookup ...
        return {"context": "Source: GridScan Agent\nAGENT ANSWER:\n0 ADA", "reply": None, "hint": ""}

    async def kb(*a, **k):
        return ""

    async def claude(session_id, text, system_prompt, **kw):
        # ... and the bot is told not to do or describe the redemption check, which waits for yes.
        offer = {"stage": "address", "address": BASE}
        assert (rc.lookup_hint(offer) in system_prompt) == (BASE in text)
        assert rc.ADDRESS_HINT not in system_prompt
        return "Thanks for the address!"
    monkeypatch.setattr(rc, "check_address", check_address)
    monkeypatch.setattr(server, "_api_lookup_context", lookup)
    monkeypatch.setattr(server, "search_knowledge", kb)
    monkeypatch.setattr(server, "get_tone_examples_text", kb)
    monkeypatch.setattr(server, "call_claude", claude)
    monkeypatch.setattr(server.agentconn, "agent_url", lambda: "http://gridscan")
    run = asyncio.run

    def reply(text, extras):
        return run(server._discord_reply("i", {}, text, "discord_7", is_mentioned=True, is_dm=False, channel_id="55",
                                         guild_id="1", author_id="7", author_name="m", extras=extras))
    extras = {}
    first = reply(f"where is my NIGHT? {BASE}", extras)
    assert first.startswith("Thanks for the address!") and rc.OFFER_MARKER in first and not checked
    assert looked_up == [f"where is my NIGHT? {BASE}"]
    assert extras["offer_update"] == {"stage": "address", "address": BASE}
    run(server._set_redemption_offer("i", "55", "7", extras["offer_update"]))   # the reply was sent

    extras = {}
    second = reply("yes please", extras)
    assert checked == [BASE] and "Here's what I found" in second and "other addresses in this wallet" in second
    assert extras["redemption"] and extras["offer_update"] == {"stage": "wallet", "address": BASE}
    run(server._set_redemption_offer("i", "55", "7", extras["offer_update"]))

    extras = {}
    third = reply("actually, how do I stake?", extras)          # anything but yes cancels the offer
    assert third == "Thanks for the address!" and extras["offer_update"] is None and checked == [BASE]


def test_draft_keeps_the_offer_until_staff_post_it(monkeypatch):
    import server
    import discord_draft_agent_connection as da

    async def live_reply(instance_id, cfg, text, session_id, **kw):
        kw["extras"]["offer_update"] = {"stage": "address", "address": BASE}
        return f"Thanks!\n\n{rc.offer_text(kw['extras']['offer_update'])}"

    async def bot_config(*a, **k):
        return {}
    monkeypatch.setattr(server, "_discord_reply", live_reply)
    monkeypatch.setattr(server, "db", SimpleNamespace(bot_config=SimpleNamespace(find_one=bot_config)))
    monkeypatch.setattr(server, "_shared_discord_client", SimpleNamespace(user=SimpleNamespace(id=999)))

    class Channel:
        id, name = 55, "support"

        def history(self, limit, before):
            async def gen():
                if False:
                    yield None
            return gen()
    author = SimpleNamespace(id=7, display_name="m", name="m", bot=False, roles=[])
    trigger = SimpleNamespace(id=1, channel=Channel(), guild=SimpleNamespace(id=1), author=author, content=BASE,
                              mentions=[], reference=None, created_at=__import__("datetime").datetime(2026, 12, 10))
    result = asyncio.run(server._bot_draft("i", {}, trigger, ""))
    assert result["offer_update"] == {"set": True, "offer": {"stage": "address", "address": BASE}}
    assert da._result_fields(result)["offer_update"]["set"]


# --- the schedule through GridScan Agent V2 (default) ------------------------------------------------

def _v2(monkeypatch, answer):
    import agent_connection as agentconn
    calls = []

    async def call_tool(tool, arguments, workspace=None, timeout=20.0):
        calls.append((tool, arguments))
        return answer
    monkeypatch.setattr(agentconn, "call_tool", call_tool)
    return calls


def test_the_schedule_comes_from_v2_by_default(monkeypatch):
    assert rc.THAW_URL == rc.THAW_VIA_V2 or rc.THAW_URL.startswith("http")   # MIDNIGHT_THAW_URL may be set locally
    calls = _v2(monkeypatch, {"ok": True, "data": {"status_code": 200, "data": {"thaws": [
        {"amount": 10**9, "thawing_period_start": "2026-11-01T00:00:00Z", "status": "redeemed", "transaction_id": TX}]}}})
    out = asyncio.run(rc.thaw_schedule(BASE, url=rc.THAW_VIA_V2))
    assert calls == [("midnight_getThawSchedule", {"address": BASE})]
    assert out["ok"] and out["thaws"][0]["date"] == "2026-11-01" and out["thaws"][0]["status"] == "redeemed"


def test_v2_schedule_answers_and_failures(monkeypatch):
    _v2(monkeypatch, {"ok": True, "data": {"status_code": 400, "data": {"type": "no_redeemable_thaws"}}})
    assert asyncio.run(rc.thaw_schedule(BASE, url=rc.THAW_VIA_V2))["none_found"]
    _v2(monkeypatch, {"ok": True, "data": {"status_code": 0, "data": "circuit breaker is OPEN"}})
    assert asyncio.run(rc.thaw_schedule(BASE, url=rc.THAW_VIA_V2))["error"] == "the redemption portal isn't reachable"
    _v2(monkeypatch, {"ok": False, "error": "HTTP 403", "data": None})
    out = asyncio.run(rc.thaw_schedule(BASE, url=rc.THAW_VIA_V2))
    assert not out["ok"] and out["error"] == "the lookup service didn't answer (HTTP 403)"
    _v2(monkeypatch, {"ok": True, "data": {"status_code": 200, "data": {"nope": 1}}})
    assert "expected form" in asyncio.run(rc.thaw_schedule(BASE, url=rc.THAW_VIA_V2))["error"]


def test_call_tool_posts_to_v2_with_bridgebots_key(monkeypatch):
    import httpx
    import agent_connection as agentconn
    seen = []

    def handler(request):
        seen.append(request)
        return httpx.Response(200, json={"success": True, "status_code": 200, "data": {"thaws": []}})
    real = httpx.AsyncClient
    monkeypatch.setattr(agentconn.httpx, "AsyncClient", lambda **kw: real(transport=httpx.MockTransport(handler), **kw))
    monkeypatch.setenv("GRIDSCAN_AGENT_URL", "http://v2.test")
    monkeypatch.setenv("GRIDSCAN_AGENT_TOKEN", "bb-key")
    r = asyncio.run(agentconn.call_tool("midnight_getThawSchedule", {"address": BASE}))
    assert r["ok"] and r["data"]["status_code"] == 200
    assert seen[0].url.path == "/api/tools/midnight_getThawSchedule/call" and seen[0].headers["x-api-key"] == "bb-key"


# --- other identifiers: stake addresses, transaction and block hashes, mistyped values ------------------

BLOCK = "b" * 64
OTHER = "c" * 64


def _identify(monkeypatch, kinds=None, ok=True):
    import agent_connection as agentconn
    calls = []

    async def identify(text, workspace=None, timeout=10.0):
        calls.append(text)
        found = [{"value": h, "kind": (kinds or {}).get(h, "hash")} for h in text.split()]
        return {"ok": ok, "identifiers": found if ok else [], "error": "" if ok else "timed out"}
    monkeypatch.setattr(agentconn, "identify", identify)
    return calls


def test_finding_stake_addresses_hashes_and_broken_values():
    assert rc.find_stake_addresses(f"wallet {STAKE} and {STAKE[:-1]}x") == [STAKE]
    assert rc.find_hashes(f"tx {TX.upper()} and {TX}#0 and {BLOCK}") == [TX, BLOCK]
    assert rc.find_hashes("a" * 63 + " " + "a" * 65) == []
    assert rc.broken_identifiers(f"{BASE} {BASE[:-1]}q {STAKE[:40]} addr1") == [f"{BASE[:-1]}q", STAKE[:40]]


def test_offers_go_by_what_each_identifier_really_is(monkeypatch):
    run = asyncio.run
    calls = _identify(monkeypatch, {TX: "tx_hash", BLOCK: "block_hash"})
    assert run(rc.offer_for(f"my address {BASE} tx {TX}")) == ({"stage": "address", "address": BASE}, rc.ADDRESS_HINT)
    assert run(rc.offer_for(f"my wallet {STAKE}")) == ({"stage": "stake", "address": STAKE}, rc.STAKE_HINT)
    assert not calls                                    # no hash lookup when an address settles it
    assert run(rc.offer_for(f"here's my address: {TX}")) == ({"stage": "tx", "address": TX}, rc.TX_HINT)
    offer, hint = run(rc.offer_for(f"my address is {BLOCK}"))
    assert offer is None and "block hash" in hint and "addr1" in hint
    offer, hint = run(rc.offer_for(f"is this mine {OTHER}"))
    assert offer is None and "no transaction or block" in hint
    offer, hint = run(rc.offer_for(f"my address {BASE[:60]}"))
    assert offer is None and "cut off" in hint and "address" in hint
    assert run(rc.offer_for("how do I redeem?")) == (None, "")


def test_no_hash_hint_when_v2_cant_say(monkeypatch):
    _identify(monkeypatch, ok=False)
    assert asyncio.run(rc.offer_for(f"my address {TX}")) == (None, "")


def test_offer_texts_for_every_stage():
    assert rc.OFFER_MARKER in rc.offer_text({"stage": "stake", "address": STAKE})
    assert "stake address" in rc.offer_text({"stage": "stake", "address": STAKE})
    tx = rc.offer_text({"stage": "tx", "address": TX})
    assert rc.OFFER_MARKER in tx and "transaction" in tx and TX[:8] in tx


def test_stake_check_covers_the_wallets_addresses(monkeypatch):
    async def schedule(address, client=None, url=None):
        return {"ok": True, "thaws": [], "error": None, "none_found": True}
    monkeypatch.setattr(rc, "thaw_schedule", schedule)
    tools, calls = _tools(wallet=[BASE, ENTERPRISE])
    wallet = asyncio.run(rc.check_stake(tools, STAKE))
    assert wallet["ok"] and [r["address"] for r in wallet["results"]] == [BASE, ENTERPRISE]
    assert (rc.ACCOUNT_ADDRESSES_TOOL, {"stake_address": STAKE}) in calls
    text = rc.stake_report(wallet)
    assert text.startswith("I checked 2 addresses in that wallet.") and "None of them has" in text
    assert "nothing to check" in rc.stake_report({"ok": True, "total": 0, "results": []})


def test_tx_check_covers_the_addresses_it_sent_to(monkeypatch):
    async def schedule(address, client=None, url=None):
        return {"ok": True, "thaws": [], "error": None, "none_found": True}
    monkeypatch.setattr(rc, "thaw_schedule", schedule)
    source = {"hash": TX, "inputs": [{"address": ENTERPRISE, "amount": []}],
              "outputs": [{"address": BASE, "amount": []}, {"address": ENTERPRISE, "amount": []},
                          {"address": "not-an-address", "amount": []}]}
    tools, calls = _tools(source=source)
    result = asyncio.run(rc.check_tx(tools, TX))
    assert result["ok"] and [r["address"] for r in result["results"]] == [BASE]      # change back is left out
    text = rc.tx_report(result)
    assert text.startswith(f"That transaction (`{TX[:8]}") and "sent to 1 address." in text and "It has no" in text
    tools, _ = _tools(source={"hash": TX, "inputs": [], "outputs": "?"})
    assert "couldn't be read" in rc.tx_report(asyncio.run(rc.check_tx(tools, TX)))


def test_bot_offers_a_tx_check_and_runs_it_on_yes(monkeypatch):
    offers = Offers()
    server = _server(monkeypatch, offers)
    _identify(monkeypatch, {TX: "tx_hash", BLOCK: "block_hash"})
    ran = []

    async def check_tx(tools, tx, limit=rc.WALLET_LIMIT):
        ran.append(tx)
        return {"ok": True, "tx": tx, "total": 0, "results": []}

    async def no_lookup(instance_id, text, *a, **k):
        return {"context": "", "reply": None, "hint": ""}

    async def kb(*a, **k):
        return ""
    prompts = []

    async def claude(session_id, text, system_prompt, **kw):
        prompts.append(system_prompt)
        return "Noted."
    monkeypatch.setattr(rc, "check_tx", check_tx)
    monkeypatch.setattr(server, "_api_lookup_context", no_lookup)
    monkeypatch.setattr(server, "search_knowledge", kb)
    monkeypatch.setattr(server, "get_tone_examples_text", kb)
    monkeypatch.setattr(server, "call_claude", claude)
    monkeypatch.setattr(server.agentconn, "agent_url", lambda: "http://gridscan")
    run = asyncio.run

    def reply(text, extras):
        return run(server._discord_reply("i", {}, text, "discord_7", is_mentioned=True, is_dm=False, channel_id="55",
                                         guild_id="1", author_id="7", author_name="m", extras=extras))
    extras = {}
    first = reply(f"here's my address {TX}", extras)
    assert rc.TX_HINT in prompts[-1] and rc.OFFER_MARKER in first and "transaction" in first
    assert extras["offer_update"] == {"stage": "tx", "address": TX} and not ran
    run(server._set_redemption_offer("i", "55", "7", extras["offer_update"]))
    extras = {}
    second = reply("yes", extras)
    assert ran == [TX] and "didn't send anything" in second and extras["offer_update"] is None

    extras = {}
    third = reply(f"my address is {BLOCK}", extras)
    assert third == "Noted." and "block hash" in prompts[-1] and extras.get("offer_update") is None


def test_identify_posts_to_v2(monkeypatch):
    import httpx
    import agent_connection as agentconn
    seen = []

    def handler(request):
        seen.append(request)
        return httpx.Response(200, json={"identifiers": [{"value": TX, "kind": "tx_hash", "valid": True}]})
    real = httpx.AsyncClient
    monkeypatch.setattr(agentconn.httpx, "AsyncClient", lambda **kw: real(transport=httpx.MockTransport(handler), **kw))
    monkeypatch.setenv("GRIDSCAN_AGENT_URL", "http://v2.test")
    monkeypatch.setenv("GRIDSCAN_AGENT_TOKEN", "bb-key")
    r = asyncio.run(agentconn.identify(f"is {TX} mine"))
    assert r["ok"] and r["identifiers"][0]["kind"] == "tx_hash"
    assert seen[0].url.path == "/api/identify" and seen[0].headers["x-api-key"] == "bb-key"


# --- addresses that have never been used -------------------------------------------------------------

def test_an_unused_address_has_no_history_not_an_error():
    tools, _ = _tools(list_status=404)
    receipt = asyncio.run(rc.night_receipt(tools, BASE))
    assert receipt["ok"] and receipt["night"]["no_history"]
    line = rc.receipt_line({"receipt": receipt})
    assert "no transactions on chain yet" in line and "404" not in line


def test_an_unused_address_still_gets_its_schedule(monkeypatch):
    async def schedule(address, client=None, url=None):
        return {"ok": True, "thaws": [{"date": "2026-12-10", "amount": "2,858.868785 NIGHT", "raw": 2858868785,
                                       "status": "redeemable", "tx": None}], "error": None}
    monkeypatch.setattr(rc, "thaw_schedule", schedule)
    tools, _ = _tools(list_status=404)
    report = rc.address_report(asyncio.run(rc.check_address(tools, BASE)))
    assert "2026-12-10: 2,858.868785 NIGHT, redeemable" in report and "never been used" in report


def test_an_unused_stake_address_has_nothing_to_check():
    tools, _ = _tools(wallet_status=404)
    assert asyncio.run(rc.wallet_addresses(tools, STAKE)) == ([], None)
    wallet = asyncio.run(rc.check_stake(tools, STAKE))
    assert "nothing to check" in rc.stake_report(wallet)


# --- spec 058: direct reads, no model ------------------------------------------------------------------

def test_no_night_and_amounts_per_transaction():
    tools, _ = _tools()
    assert asyncio.run(rc.night_receipt(tools, BASE))["night"] == {"received": False}
    out = lambda *pairs: {"outputs": [{"address": a, "amount": [{"unit": NIGHT, "quantity": str(q)}]} for a, q in pairs]}
    assert rc.night_received(out((BASE, 1), (BASE, 2), (ENTERPRISE, 40)), BASE) == 3
    assert rc.night_received(out((ENTERPRISE, 40)), BASE) == 0
    for bad in (None, {}, {"outputs": [{"address": BASE}]}, out((BASE, "1e9"))):
        assert rc.night_received(bad, BASE) is None


def test_gridscan_failures_are_named_and_a_busy_answer_is_retried(monkeypatch):
    monkeypatch.setattr(rc, "RETRY_DELAY", 0)
    tools, calls = _tools([(TX, 1793491200, 7)], busy=1)
    receipt = asyncio.run(rc.night_receipt(tools, BASE))
    assert receipt["ok"] and receipt["night"]["tx"] == TX and len(calls) == 3        # the list was asked twice
    tools, _ = _tools(list_status=401)
    assert asyncio.run(rc.night_receipt(tools, BASE))["error"] == "the GridScan API refused the request (HTTP 401)"
    tools, _ = _tools(list_status=500)
    assert "HTTP 500 for the transaction list" in asyncio.run(rc.night_receipt(tools, BASE))["error"]

    async def down(tool, arguments):
        return {"ok": False, "error": "timed out"}
    assert asyncio.run(rc.night_receipt(down, BASE))["error"] == "the GridScan agent didn't answer (timed out)"

    async def odd(tool, arguments):
        return {"ok": True, "data": {"status_code": 200, "data": [{"tx_hash": "short", "block_time": 1}]}}
    assert "expected form" in asyncio.run(rc.night_receipt(odd, BASE))["error"]


def test_server_reads_gridscan_directly_with_the_workspace(monkeypatch):
    import server
    seen = []

    async def call_tool(tool, arguments, workspace=None, timeout=None):
        seen.append((tool, arguments, workspace))
        return {"ok": True, "data": {"status_code": 200, "data": []}}
    monkeypatch.setattr(server.agentconn, "agent_url", lambda: "http://gridscan")
    monkeypatch.setattr(server.agentconn, "call_tool", call_tool)
    tools = server._redemption_tools("inst-9")
    receipt = asyncio.run(rc.night_receipt(tools, BASE))
    assert receipt["night"] == {"received": False}
    assert seen == [(rc.ADDRESS_TXS_TOOL, {"address": BASE, "order": "desc", "count": 20}, "inst-9")]
    monkeypatch.setattr(server.agentconn, "agent_url", lambda: "")
    assert server._redemption_tools("inst-9") is None


def test_lookup_hints_by_stage():
    assert "a Cardano address" in rc.lookup_hint({"stage": "address", "address": BASE})
    tx = rc.lookup_hint({"stage": "tx", "address": TX})
    assert "transaction hash" in tx and "added after your reply" in tx and rc._MIXUP in tx
    assert "whole wallet" in rc.lookup_hint({"stage": "stake", "address": STAKE})


# Spec 061: skipped thaws roll into the next one, whose amount includes them (ticket 9670's schedule).
def _thaw(date, raw, status, tx=None):
    return {"date": date, "amount": rc.night_amount(raw), "raw": raw, "status": status, "tx": tx}


def _schedule(*thaws):
    return {"schedule": {"ok": True, "thaws": list(thaws), "error": None}, "receipt": {"night": {"tx": TX}}}


def test_skipped_thaws_say_where_they_went_and_are_not_added_again():
    lines = rc.schedule_lines(_schedule(_thaw("2026-02-26", 22942156802, "skipped"),
                                        _thaw("2026-05-27", 45884313604, "skipped"),
                                        _thaw("2026-08-25", 68826470406, "skipped"),
                                        _thaw("2026-11-23", 91768627209, "confirmed", TX)))
    assert lines[1] == ("• 2026-02-26: 22,942.156802 NIGHT, skipped (not redeemed separately: rolled into the "
                        "2026-05-27 thaw, whose amount includes it)")
    assert "rolled into the 2026-11-23 thaw" in lines[3]
    assert lines[4].startswith("• 2026-11-23: 91,768.627209 NIGHT, confirmed (tx") and "latest NIGHT receipt" in lines[4]
    assert lines[5] == ("Skipped thaws aren't extra NIGHT: each one rolled into the next thaw. "
                        "Allocation: 91,768.627209 NIGHT. Nothing is left to redeem.")
    assert "229,421" not in "\n".join(lines)


def test_a_last_skipped_thaw_counts_and_leaves_something_to_redeem():
    lines = rc.schedule_lines(_schedule(_thaw("2026-08-25", 10**7, "confirmed", TX), _thaw("2026-11-23", 10**7, "skipped")))
    assert lines[2].endswith("skipped (no later thaw listed)")
    assert len(lines) == 3  # nothing rolled over, and not everything is redeemed


def test_an_upcoming_thaw_after_a_skipped_one_is_not_nothing_left():
    lines = rc.schedule_lines(_schedule(_thaw("2026-08-25", 10**7, "skipped"), _thaw("2026-11-23", 2 * 10**7, "upcoming")))
    assert lines[-1] == ("Skipped thaws aren't extra NIGHT: each one rolled into the next thaw. "
                         "Allocation: 20.000000 NIGHT.")


def test_a_plain_redeemed_schedule_just_says_nothing_is_left():
    lines = rc.schedule_lines(_schedule(_thaw("2026-08-25", 10**7, "redeemed", TX), _thaw("2026-11-23", 10**7, "confirmed")))
    assert lines[-1] == "Nothing is left to redeem."
    assert not any("Allocation" in line for line in lines)


# Spec 062: the known portal issue, a redeemable thaw that was already redeemed.
OTHER_TX = "d" * 64
LATE_TX = "e" * 64


def _checked(thaws, payouts, complete=True):
    result = _schedule(*thaws)
    return {**result, "payouts": [{"tx": tx, "raw": raw, "when": 0, "date": date} for tx, raw, date in payouts],
            "complete": complete}


def test_a_redeemable_thaw_already_paid_out_says_so():
    result = _checked([_thaw("2026-08-25", 10**7, "confirmed", TX), _thaw("2026-11-23", 10**7, "redeemable")],
                      [(TX, 10**7, "2026-08-30 10:00 UTC"), (OTHER_TX, 10**7, "2026-11-29 19:04 UTC")])
    check = rc.redeemable_check(result)
    assert check["state"] == "already_redeemed"
    assert check["text"] == ("⚠️ The portal shows 10.000000 NIGHT as redeemable (2026-11-23), but this address has "
                             "already received 20.000000 NIGHT in 2 redemption payouts, which covers the whole "
                             "allocation of 20.000000 NIGHT. This is a known portal issue: the portal can still show an "
                             "allocation that has already been redeemed. The NIGHT is already at this address, so a "
                             "manual redemption will fail and isn't needed.")
    assert rc.schedule_lines(result)[-1] == check["text"]
    partly = _checked([_thaw("2026-05-27", 10**7, "confirmed", TX), _thaw("2026-08-25", 10**7, "redeemable"),
                       _thaw("2027-02-21", 10**7, "upcoming")],
                      [(TX, 10**7, "2026-05-30 10:00 UTC"), (OTHER_TX, 10**7, "2026-08-29 19:04 UTC")])
    assert "which covers the redeemable amount" in rc.redeemable_check(partly)["text"]


def test_a_redeemable_thaw_not_paid_out_still_needs_redeeming():
    thaws = [_thaw("2026-08-25", 10**7, "confirmed", TX), _thaw("2026-11-23", 10**7, "redeemable")]
    check = rc.redeemable_check(_checked(thaws, [(TX, 10**7, "2026-08-30 10:00 UTC")]))
    assert check["state"] == "not_paid_out"
    assert check["text"] == ("The portal shows 10.000000 NIGHT as redeemable (2026-11-23), and no redemption payout "
                             "on chain covers it (payouts received in its transactions: 10.000000 NIGHT), so it still "
                             "needs redeeming.")
    window = rc.redeemable_check(_checked(thaws, [(TX, 10**7, "2026-08-30 10:00 UTC")], complete=False))
    assert "in its newest 20 transactions" in window["text"]


def test_no_redeemable_thaw_or_no_receipt_read_no_check():
    assert rc.redeemable_check(_checked([_thaw("2026-11-23", 10**7, "confirmed", TX)], [(TX, 10**7, "x")])) is None
    assert rc.redeemable_check(_schedule(_thaw("2026-11-23", 10**7, "redeemable"))) is None  # receipts not read


def test_a_skipped_thaw_a_payout_matches_shows_as_redeemed():
    # Ticket 9665: the portal says 2026-06-21 was skipped, but exactly that amount arrived on 2026-06-29.
    result = _checked([_thaw("2026-03-23", 2229157256, "confirmed", TX), _thaw("2026-06-21", 2229157256, "skipped"),
                       _thaw("2026-09-19", 4458314515, "redeemable")],
                      [(TX, 2229157256, "2026-03-23 00:25 UTC"), (OTHER_TX, 2229157256, "2026-06-29 23:53 UTC"),
                       (LATE_TX, 2229157259, "2026-09-19 00:00 UTC")])
    lines = rc.schedule_lines(result)
    assert lines[2] == ("• 2026-06-21: 2,229.157256 NIGHT, skipped (but the chain shows it redeemed: 2,229.157256 NIGHT "
                        "on 2026-06-29 23:53 UTC, tx `dddddddd…dddd`)")
    assert rc.redeemable_check(result)["state"] == "already_redeemed"
    assert lines[4] == "Allocation: 6,687.471771 NIGHT."  # no "rolled into the next thaw": the chain shows it paid
    early = _checked([_thaw("2026-06-21", 10**7, "skipped"), _thaw("2026-09-19", 2 * 10**7, "redeemable")],
                     [(OTHER_TX, 10**7, "2026-06-01 10:00 UTC")])
    assert rc.paid_skipped(early) == {}  # before the thaw's date: not that thaw


def test_only_script_paid_receipts_are_redemption_payouts():
    def tx(h, sender, night):
        return {"hash": h, "inputs": [{"address": sender, "amount": [{"unit": NIGHT, "quantity": str(night)}]}],
                "outputs": [{"address": BASE, "amount": [{"unit": "lovelace", "quantity": "1"},
                                                         {"unit": NIGHT, "quantity": str(night)}]}]}
    utxos = {TX: tx(TX, SCRIPT, 5), OTHER_TX: tx(OTHER_TX, ENTERPRISE, 7)}
    payouts = rc.redemption_payouts(utxos, {TX: 1766000000, OTHER_TX: 1766000100}, BASE)
    assert [(p["tx"], p["raw"]) for p in payouts] == [(TX, 5)]
