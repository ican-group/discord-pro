"""Redemption portal checks in Discord chat (spec 036).

When a member's Discord message contains a Cardano mainnet address, the bot asks first, and checks
nothing until the member says yes (a stake address or a transaction hash gets the same kind of offer:
see "Other identifiers" below):

1. The bot offers to check the address on the Midnight redemption portal.
2. On "yes": the address's redemption (thaw) schedule from the Midnight redemption API, its latest
   NIGHT receipt (through the GridScan agent), and where that NIGHT came from (a redemption payout
   from a script address, or a wallet-to-wallet transfer).
3. When the address has a stake key, the bot then offers to check other addresses in the same wallet.
4. On "yes": up to WALLET_LIMIT other addresses of the wallet (found through the GridScan agent) get
   the same NIGHT receipt and redemption schedule check.

Other identifiers: members often paste the wrong thing. A stake address (stake1…) stands for a whole
wallet, so the offer is to check that wallet's addresses. A transaction hash gets an offer to check the
addresses it sent to. A block hash, or an address that is mistyped or cut off, gets no offer: the bot's
answer says what it is and what to send instead. Transaction and block hashes look the same, so GridScan
Agent V2 looks the hash up to tell them apart (agent_connection.identify).

Anything other than "yes" cancels an open offer, and the bot answers as usual. The address checks,
the receipt question and the readings are ported from zendesk-kb-agent's ticket_agent (addresses.py and
onchain.py); the ZD agent itself is unchanged. Results are written here in code, so a model can't
reword amounts or dates.

``chat`` arguments are ``async (message) -> dict`` in agent_connection.chat's shape (``ok``, ``reply``,
``tool_calls``, ``raw_json``, ``error``): the caller adds the key and the activity log.
"""
from __future__ import annotations

import asyncio
import logging
import os
import re
from datetime import datetime, timedelta, timezone
from typing import Any, Awaitable, Callable, Dict, List, Optional

import httpx

logger = logging.getLogger(__name__)

Chat = Callable[[str], Awaitable[Dict[str, Any]]]

WALLET_LIMIT = 5                     # other addresses of the wallet checked on "yes"
OFFER_TTL = timedelta(minutes=15)    # an offer the member hasn't answered in this time lapses
THAW_TIMEOUT = 20.0
# "v2" (default): the schedule comes from GridScan Agent V2's Midnight API, like every other app's. A URL with
# {address} in MIDNIGHT_THAW_URL calls the redemption API directly instead (rollback).
THAW_VIA_V2 = "v2"
V2_THAW_TOOL = "midnight_getThawSchedule"
THAW_URL = (os.environ.get("MIDNIGHT_THAW_URL") or THAW_VIA_V2).strip()

# ---------------------------------------------------------------- addresses (bech32, CIP-19)

_BECH32 = "qpzry9x8gf2tvdw0s3jn54khce6mua7l"
_ADDR_RE = re.compile(r"(?<![A-Za-z0-9_])(addr1[a-z0-9]{50,})")
_GEN = (0x3B6A57B2, 0x26508E6D, 0x1EA119FA, 0x3D4233DD, 0x2A1462B3)
_SIZES = {**{t: 57 for t in range(4)}, 6: 29, 7: 29}   # base and enterprise payload lengths


def _polymod(values) -> int:
    chk = 1
    for v in values:
        top = chk >> 25
        chk = (chk & 0x1FFFFFF) << 5 ^ v
        for i in range(5):
            chk ^= _GEN[i] if (top >> i) & 1 else 0
    return chk


def _hrp_expand(hrp: str) -> List[int]:
    return [ord(x) >> 5 for x in hrp] + [0] + [ord(x) & 31 for x in hrp]


def _convert(data, frm: int, to: int, pad: bool) -> Optional[List[int]]:
    acc = bits = 0
    out = []
    for v in data:
        acc = (acc << frm) | v
        bits += frm
        while bits >= to:
            bits -= to
            out.append((acc >> bits) & ((1 << to) - 1))
    if pad and bits:
        out.append((acc << (to - bits)) & ((1 << to) - 1))
    elif not pad and (bits >= frm or (acc << (to - bits)) & ((1 << to) - 1)):
        return None
    return out


def _decode(value: str, want_hrp: str) -> Optional[bytes]:
    """The payload of a valid lower-case bech32 string with this prefix, else None (checksum included)."""
    hrp, _, data = value.rpartition("1")
    if hrp != want_hrp or value != value.lower() or any(ch not in _BECH32 for ch in data):
        return None
    values = [_BECH32.index(ch) for ch in data]
    if len(values) < 7 or _polymod(_hrp_expand(hrp) + values) != 1:
        return None
    raw = _convert(values[:-6], 5, 8, False)
    return bytes(raw) if raw else None


def _payload(address: str) -> Optional[bytes]:
    """The decoded bytes of a valid mainnet payment address (base or enterprise), else None."""
    payload = _decode(address, "addr")
    if not payload:
        return None
    kind, network = payload[0] >> 4, payload[0] & 0x0F
    if network != 1 or _SIZES.get(kind) != len(payload):
        return None
    return payload


def bech32_encode(hrp: str, payload: bytes) -> str:
    data = _convert(payload, 8, 5, True)
    checksum = _polymod(_hrp_expand(hrp) + data + [0] * 6) ^ 1
    return hrp + "1" + "".join(_BECH32[d] for d in data + [(checksum >> 5 * (5 - i)) & 31 for i in range(6)])


def find_addresses(text: str) -> List[str]:
    """Valid Cardano mainnet payment addresses in a message, first seen first."""
    out: List[str] = []
    for a in _ADDR_RE.findall(text or ""):
        if a not in out and _payload(a):
            out.append(a)
    return out


_STAKE_RE = re.compile(r"(?<![A-Za-z0-9_])(stake1[a-z0-9]{50,})")
_HASH_RE = re.compile(r"(?<![A-Za-z0-9_#])([0-9a-fA-F]{64})(?![A-Za-z0-9_])")
# Anything that starts like an address or a stake address, valid or not.
_LOOKALIKE_RE = re.compile(r"(?<![A-Za-z0-9_])((?:addr|stake)1[0-9A-Za-z]{6,})")


def is_stake_address(value: str) -> bool:
    payload = _decode(value, "stake")
    return bool(payload) and len(payload) == 29 and payload[0] in (0xE1, 0xF1)


def find_stake_addresses(text: str) -> List[str]:
    """Valid Cardano mainnet stake (reward) addresses in a message, first seen first."""
    out: List[str] = []
    for a in _STAKE_RE.findall(text or ""):
        if a not in out and is_stake_address(a):
            out.append(a)
    return out


def find_hashes(text: str) -> List[str]:
    """64-hex hashes in a message (transaction or block hashes: they look the same), lower-cased."""
    out: List[str] = []
    for h in _HASH_RE.findall(text or ""):
        if h.lower() not in out:
            out.append(h.lower())
    return out


def broken_identifiers(text: str) -> List[str]:
    """Values that start like an address or a stake address but aren't valid ones: mistyped or cut off."""
    out: List[str] = []
    for v in _LOOKALIKE_RE.findall(text or ""):
        if v not in out and not _payload(v) and not is_stake_address(v):
            out.append(v)
    return out


def payment_kind(address: str) -> Optional[str]:
    """"script" for a script (smart contract) payment credential, "wallet" for a key, None otherwise."""
    payload = _payload(address)
    return None if payload is None else ("script" if (payload[0] >> 4) % 2 else "wallet")


def stake_address(address: str) -> Optional[str]:
    """The wallet's stake (reward) address, from a base address's delegation part; None for an
    enterprise address (no stake key, so the wallet's other addresses can't be found)."""
    payload = _payload(address)
    if payload is None or (payload[0] >> 4) > 3:
        return None
    script = (payload[0] >> 4) in (2, 3)               # types 2 and 3: the delegation part is a script
    return bech32_encode("stake", bytes([(0xF0 if script else 0xE0) | 1]) + payload[29:57])


def short_address(address: str) -> str:
    return f"{address[:12]}…{address[-6:]}"


# ---------------------------------------------------------------- latest NIGHT receipt (GridScan agent)

NIGHT_UNIT = "0691b2fecca1ac4f53cb6dfb00b7013e561d1f34403b957cbb5af1fa4e49474854"
TX_WINDOW = 20
OUT_OF_ROUNDS = "couldn't complete the analysis"

QUESTION = """For Cardano mainnet address {address}: list every transaction in which this address received NIGHT \
(asset unit {night_unit}), among its {window} most recent transactions. Use only data the API returns.
Make exactly these API calls, in this order:
1. GET /api/addresses/{address}/transactions with order=desc and count={window} (newest first; the default order \
is oldest first, so order=desc is required).
2. In one single round, GET /api/txs/<hash>/utxos for every transaction from step 1 at once (all in parallel, \
not one by one). A transaction is a NIGHT receipt when an output to this address contains the NIGHT unit.
Then reply with only these lines and nothing else:
- one line per NIGHT receipt, in any order:
NIGHT receipt: block_time=<raw block_time integer> | <NIGHT amount this address received in that tx, as \
quantity_display> | <full tx hash>
- or, if there are none:
NIGHT receipts: none
- or, if the API says the address has no transaction history (no_history):
NIGHT receipts: no history
- or, if something couldn't be fetched:
Lookup problem: <what couldn't be fetched>
Write the raw block_time integer from the API, not a date; this system converts it."""
SOURCE_QUESTION = "/raw Make exactly one API call, GET /api/txs/{tx}/utxos, and nothing else. Then reply only: done"
WALLET_QUESTION = ("/raw Make exactly one API call, GET /api/accounts/{stake}/addresses, and nothing else. "
                   "Then reply only: done")

_RECEIPT = re.compile(r"^\W*NIGHT receipt:\s*(.+)$", re.I | re.M)
_NONE = re.compile(r"^\W*NIGHT receipts:\s*none\W*$", re.I | re.M)
_NO_HISTORY = re.compile(r"^\W*NIGHT receipts:\s*no history\W*$", re.I | re.M)
_PROBLEM = re.compile(r"Lookup problem:\s*(.+)", re.I)
_DATE = re.compile(r"^(\d{4}-\d{2}-\d{2})(?: (\d{2}:\d{2})(?::(\d{2}))?)?(?: UTC)?$")
_TX = re.compile(r"^`?([0-9a-f]{64})`?$")
_BLOCK_TIME = re.compile(r"\bblock_time\s*[=:]\s*`?(\d{9,11})`?")
_ADDRESS = re.compile(r"^[A-Za-z0-9_]{20,130}$")


def with_dates(reply: str) -> str:
    """Replace each raw block_time with its UTC date and time (models convert Unix times unreliably)."""
    return _BLOCK_TIME.sub(lambda m: datetime.fromtimestamp(int(m.group(1)), timezone.utc)
                           .strftime("%Y-%m-%d %H:%M UTC"), reply)


def _when(text: str) -> Optional[datetime]:
    m = _DATE.match(text)
    if not m:
        return None
    return datetime.strptime(f"{m.group(1)} {m.group(2) or '00:00'}:{m.group(3) or '00'}", "%Y-%m-%d %H:%M:%S")


def parse_receipt(reply: str) -> tuple:
    """(night, error): night is {"received": False} or the latest receipt {"received": True, "date",
    "amount", "tx", "receipts"}, chosen here in code by date."""
    if _NO_HISTORY.search(reply) and not _RECEIPT.search(reply):
        return {"received": False, "no_history": True}, None
    receipts, bad = [], 0
    for value in _RECEIPT.findall(reply):
        parts = [p.strip().strip("`*").strip() for p in value.split("|")]
        if len(parts) == 3 and _when(parts[0]) and "NIGHT" in parts[1] and _TX.match(parts[2]):
            receipts.append({"date": parts[0], "amount": parts[1], "tx": _TX.match(parts[2]).group(1)})
        else:
            bad += 1
    if receipts and not bad and not _NONE.search(reply):
        latest = max(receipts, key=lambda r: _when(r["date"]))
        return {"received": True, **latest, "receipts": len({r["tx"] for r in receipts})}, None
    if not receipts and not bad and _NONE.search(reply):
        return {"received": False}, None
    if OUT_OF_ROUNDS in reply:
        return None, "the GridScan agent ran out of API-call rounds"
    if m := _PROBLEM.search(reply):
        return None, f"the GridScan agent couldn't check: {m.group(1).strip()[:200]}"
    return None, "the GridScan agent's answer wasn't in the expected form"


def _no_history(result: Dict[str, Any]) -> bool:
    """GridScan Agent V2 found the address valid but never used (it marks such calls no_history)."""
    return any(isinstance(c, dict) and c.get("no_history") for c in result.get("tool_calls") or [])


async def night_receipt(chat: Chat, address: str) -> Dict[str, Any]:
    result = await chat(QUESTION.format(address=address, night_unit=NIGHT_UNIT, window=TX_WINDOW))
    if not result.get("ok"):
        return {"ok": False, "error": f"the GridScan agent didn't answer ({result.get('error') or 'failed'})"}
    night, error = parse_receipt(with_dates((result.get("reply") or "").strip()))
    if error and _no_history(result):       # the reply wasn't in form, but the API's answer is clear
        night, error = {"received": False, "no_history": True}, None
    return {"ok": error is None, "night": night, "error": error}


def _raw(result: Dict[str, Any], suffix: str):
    return next((e.get("data") for e in result.get("raw_json") or []
                 if isinstance(e, dict) and str(e.get("endpoint", "")).endswith(suffix)), None)


def parse_source(data, address: str, tx: str) -> Optional[Dict[str, Any]]:
    """Who spent NIGHT into the receipt tx, from its raw inputs: [{address, kind, utxos: [raw NIGHT per UTxO]}]."""
    if not isinstance(data, dict) or not isinstance(data.get("inputs"), list) or data.get("hash") not in (None, tx):
        return None
    senders: Dict[str, List[int]] = {}
    for i in data["inputs"]:
        if isinstance(i, dict) and (i.get("collateral") or i.get("reference")):
            continue  # collateral and reference inputs aren't spent into the tx
        if not isinstance(i, dict) or not isinstance(i.get("address"), str) or not _ADDRESS.match(i["address"]) \
                or not isinstance(i.get("amount"), list):
            return None
        for a in i["amount"]:
            if isinstance(a, dict) and a.get("unit") == NIGHT_UNIT:
                if not str(a.get("quantity", "")).isdigit():
                    return None
                senders.setdefault(i["address"], []).append(int(a["quantity"]))
    return {"senders": [{"address": a, "kind": "self" if a == address else (payment_kind(a) or "unknown"),
                         "utxos": q} for a, q in senders.items()]}


async def receipt_source(chat: Chat, address: str, tx: str) -> Dict[str, Any]:
    result = await chat(SOURCE_QUESTION.format(tx=tx))
    if not result.get("ok"):
        return {"ok": False, "tx": tx, "error": f"the GridScan agent didn't answer ({result.get('error') or 'failed'})"}
    data = _raw(result, f"/txs/{tx}/utxos")
    parsed = parse_source(data, address, tx) if data is not None else None
    if parsed is None:
        return {"ok": False, "tx": tx, "error": "the transaction couldn't be read"}
    return {"ok": True, "tx": tx, **parsed}


# ---------------------------------------------------------------- redemption schedule (Midnight API)

# The redemption API refuses requests that don't look like they come from the redemption site.
THAW_HEADERS = {
    "accept": "application/json, text/plain, */*",
    "accept-language": "en-US,en;q=0.9,en-IE;q=0.8,en-GB;q=0.7",
    "origin": "https://redeem.midnight.gd",
    "priority": "u=1, i",
    "referer": "https://redeem.midnight.gd/",
    "sec-ch-ua": '"Chromium";v="158", "Not.A/Brand";v="24", "Microsoft Edge";v="158"',
    "sec-ch-ua-mobile": "?0",
    "sec-ch-ua-platform": '"Windows"',
    "sec-fetch-dest": "empty",
    "sec-fetch-mode": "cors",
    "sec-fetch-site": "cross-site",
    "user-agent": ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) "
                   "Chrome/158.0.0.0 Safari/537.36 Edg/158.0.0.0"),
}
_THAW_DATE = re.compile(r"^(\d{4}-\d{2}-\d{2})")
_THAW_STATUS = re.compile(r"^[A-Za-z][A-Za-z _-]{0,29}$")
_ERROR_TYPE = re.compile(r"^[A-Za-z][A-Za-z0-9_-]{0,59}$")
NO_THAWS_TYPE = "no_redeemable_thaws"   # HTTP 400 with this type: the API has no thaws for the address


def night_amount(raw: int) -> str:
    sign, raw = ("-" if raw < 0 else ""), abs(raw)
    return f"{sign}{raw // 10**6:,}.{raw % 10**6:06d} NIGHT"


def parse_thaws(data) -> Optional[List[Dict[str, Any]]]:
    thaws = data.get("thaws") if isinstance(data, dict) else None
    if not isinstance(thaws, list):
        return None
    out = []
    for t in thaws:
        if not isinstance(t, dict):
            return None
        amount, start = t.get("amount"), _THAW_DATE.match(str(t.get("thawing_period_start") or ""))
        status, tx = str(t.get("status") or ""), t.get("transaction_id")
        if (not isinstance(amount, int) or isinstance(amount, bool) or not start or not _THAW_STATUS.match(status)
                or not (tx is None or (isinstance(tx, str) and _TX.match(tx)))):
            return None
        out.append({"date": start.group(1), "amount": night_amount(amount), "raw": amount,
                    "status": status.lower(), "tx": tx})
    return sorted(out, key=lambda t: t["date"])


async def _thaw_schedule_v2(address: str) -> Dict[str, Any]:
    """The schedule through GridScan Agent V2 (no model; BridgeBot's own key). No fallback to the direct call:
    when V2 can't answer, the member is told the portal couldn't be checked."""
    import agent_connection as agentconn
    result: Dict[str, Any] = {"ok": False, "thaws": [], "error": None}
    r = await agentconn.call_tool(V2_THAW_TOOL, {"address": address}, timeout=THAW_TIMEOUT)
    body = r.get("data") or {}
    status, data = body.get("status_code"), body.get("data")
    kind = data.get("type") if isinstance(data, dict) else None
    kind = kind if isinstance(kind, str) and _ERROR_TYPE.match(kind) else None
    if not r.get("ok"):
        result["error"] = f"the lookup service didn't answer ({r.get('error') or 'failed'})"
    elif status == 200:
        if (thaws := parse_thaws(data)) is None:
            result["error"] = "the redemption portal's answer wasn't in the expected form"
        else:
            result.update(ok=True, thaws=thaws)
    elif status == 400 and kind == NO_THAWS_TYPE:
        return {"ok": True, "thaws": [], "error": None, "none_found": True}
    elif not isinstance(status, int) or status <= 0:
        result["error"] = "the redemption portal isn't reachable"
    else:
        result["error"] = f"the redemption portal returned HTTP {status}"
    if result["error"]:
        logger.warning(f"[redemption] schedule failed for {address[:12]}…: {result['error']}")
    return result


async def thaw_schedule(address: str, client: Optional[httpx.AsyncClient] = None,
                        url: str = THAW_URL) -> Dict[str, Any]:
    if url == THAW_VIA_V2:
        return await _thaw_schedule_v2(address)
    owns = client is None
    client = client or httpx.AsyncClient(timeout=THAW_TIMEOUT)
    result: Dict[str, Any] = {"ok": False, "thaws": [], "error": None}
    try:
        response = await client.get(url.format(address=address), headers=THAW_HEADERS, timeout=THAW_TIMEOUT)
        if response.status_code != 200:
            try:
                kind = response.json().get("type")
            except Exception:
                kind = None
            kind = kind if isinstance(kind, str) and _ERROR_TYPE.match(kind) else None
            if response.status_code == 400 and kind == NO_THAWS_TYPE:
                return {"ok": True, "thaws": [], "error": None, "none_found": True}
            result["error"] = f"the redemption portal returned HTTP {response.status_code}"
        elif (thaws := parse_thaws(response.json())) is None:
            result["error"] = "the redemption portal's answer wasn't in the expected form"
        else:
            result.update(ok=True, thaws=thaws)
    except httpx.TimeoutException:
        result["error"] = f"the redemption portal didn't answer within {int(THAW_TIMEOUT)} seconds"
    except Exception as e:
        result["error"] = f"the redemption portal isn't reachable ({type(e).__name__})"
    finally:
        if owns:
            await client.aclose()
    if result["error"]:
        logger.warning(f"[redemption] schedule failed for {address[:12]}…: {result['error']}")
    return result


# ---------------------------------------------------------------- checks and what the member is told

async def check_address(chat: Optional[Chat], address: str, client: Optional[httpx.AsyncClient] = None,
                        with_source: bool = True) -> Dict[str, Any]:
    """The redemption schedule, the latest NIGHT receipt and (with_source) where it came from.
    chat None: the GridScan agent isn't available, so only the schedule is checked."""
    unavailable = {"ok": False, "error": "the GridScan agent isn't set up"}
    schedule, receipt = await asyncio.gather(
        thaw_schedule(address, client),
        night_receipt(chat, address) if chat else asyncio.sleep(0, unavailable))
    result = {"address": address, "schedule": schedule, "receipt": receipt}
    night = receipt.get("night") or {}
    if chat and with_source and night.get("received"):
        result["source"] = await receipt_source(chat, address, night["tx"])
    return result


def _short_tx(tx: str) -> str:
    return f"{tx[:8]}…{tx[-4:]}"


def receipt_line(result: Dict[str, Any]) -> str:
    receipt = result["receipt"]
    if not receipt.get("ok"):
        return f"NIGHT receipts: not checked ({receipt.get('error')})."
    night = receipt["night"]
    if night.get("no_history"):
        return "NIGHT receipts: none. This address has no transactions on chain yet (it has never been used)."
    if not night["received"]:
        return f"NIGHT receipts: none in its last {TX_WINDOW} transactions."
    return f"Latest NIGHT receipt: {night['amount']} on {night['date']} (tx `{_short_tx(night['tx'])}`)."


def schedule_lines(result: Dict[str, Any]) -> List[str]:
    schedule = result["schedule"]
    if not schedule["ok"]:
        return [f"Redemption schedule: not checked ({schedule['error']})."]
    if schedule.get("none_found") or not schedule["thaws"]:
        return ["Redemption schedule: the redemption portal has no thaws for this address."]
    latest = ((result.get("receipt") or {}).get("night") or {}).get("tx")
    lines = ["Redemption schedule (Midnight redemption portal):"]
    for t in schedule["thaws"]:
        line = f"• {t['date']}: {t['amount']}, {t['status']}"
        if t["tx"]:
            line += f" (tx `{_short_tx(t['tx'])}`{', the latest NIGHT receipt' if t['tx'] == latest else ''})"
        lines.append(line)
    return lines


_KIND_WORDS = {"script": "a script (smart contract) address", "wallet": "an ordinary wallet address",
               "unknown": "an address of a type this check can't read"}


def source_lines(result: Dict[str, Any]) -> List[str]:
    """Where the latest NIGHT receipt came from, and what that means next to the schedule. Inferences
    are worded as such."""
    source = result.get("source")
    if not source:
        return []
    if not source["ok"]:
        return [f"Where that NIGHT came from: not checked ({source['error']})."]
    others = [s for s in source["senders"] if s["kind"] != "self"]
    if not others:
        return ["Where that NIGHT came from: this same address (moved between its own UTxOs)."]
    kinds = {s["kind"] for s in others}
    text = "Where that NIGHT came from: " + "; and ".join(
        f"{_KIND_WORDS[s['kind']]} (`{short_address(s['address'])}`)" for s in others) + "."
    thaw = next((t for t in result["schedule"].get("thaws") or [] if t["tx"] == source["tx"]), None)
    if kinds == {"script"}:
        text += " That is what a redemption payout looks like."
        if thaw:
            text += f" It matches the {thaw['status']} thaw of {thaw['date']}."
    elif kinds == {"wallet"}:
        text += " That looks like a wallet-to-wallet transfer, not a redemption payout."
        if result["schedule"].get("none_found"):
            text += (" The redemption portal has nothing for this address either, so if you have an allocation "
                     "it's probably registered to another address, possibly the one that sent this NIGHT.")
    else:
        text += " It came from more than one kind of address, so it isn't clearly a redemption payout."
    return [text]


def address_report(result: Dict[str, Any]) -> str:
    return "\n".join([f"Here's what I found for `{short_address(result['address'])}`:",
                      *schedule_lines(result), receipt_line(result), *source_lines(result)])


async def wallet_addresses(chat: Chat, stake: str) -> tuple:
    """(addresses, error): the wallet's addresses, as the GridScan API lists them."""
    result = await chat(WALLET_QUESTION.format(stake=stake))
    if not result.get("ok"):
        return [], f"the GridScan agent didn't answer ({result.get('error') or 'failed'})"
    data = _raw(result, f"/accounts/{stake}/addresses")
    if isinstance(data, dict) and data.get("no_history"):
        return [], None                     # a valid stake address that has never been used
    if not isinstance(data, list):
        return [], "the wallet's addresses couldn't be read"
    out = []
    for row in data:
        a = row.get("address") if isinstance(row, dict) else row
        if isinstance(a, str) and a not in out:
            out.append(a)
    return out, None


async def _check_many(chat: Chat, addresses: List[str], limit: int) -> Dict[str, Any]:
    checked = addresses[:limit]
    async with httpx.AsyncClient(timeout=THAW_TIMEOUT) as client:
        results = list(await asyncio.gather(*(check_address(chat, a, client, with_source=False) for a in checked)))
    return {"ok": True, "total": len(addresses), "results": results}


async def check_wallet(chat: Chat, address: str, limit: int = WALLET_LIMIT) -> Dict[str, Any]:
    """The NIGHT receipt and redemption schedule of up to limit other addresses in the same wallet."""
    stake = stake_address(address)
    if not stake:
        return {"ok": False, "error": "this address has no stake key, so its wallet's other addresses can't be found"}
    found, error = await wallet_addresses(chat, stake)
    if error:
        return {"ok": False, "error": error}
    return await _check_many(chat, [a for a in found if a != address and _payload(a)], limit)


async def check_stake(chat: Chat, stake: str, limit: int = WALLET_LIMIT) -> Dict[str, Any]:
    """The same check for up to limit addresses of the wallet a stake address stands for."""
    found, error = await wallet_addresses(chat, stake)
    if error:
        return {"ok": False, "error": error}
    return await _check_many(chat, [a for a in found if _payload(a)], limit)


async def tx_receivers(chat: Chat, tx: str) -> tuple:
    """(addresses, error): the payment addresses a transaction sent to, leaving out change back to its
    own inputs (unless it only sent to them)."""
    result = await chat(SOURCE_QUESTION.format(tx=tx))
    if not result.get("ok"):
        return [], f"the GridScan agent didn't answer ({result.get('error') or 'failed'})"
    data = _raw(result, f"/txs/{tx}/utxos")
    if not isinstance(data, dict) or not isinstance(data.get("outputs"), list):
        return [], "the transaction couldn't be read"
    senders = {i.get("address") for i in data.get("inputs") or [] if isinstance(i, dict)}
    outputs: List[str] = []
    for o in data["outputs"]:
        a = o.get("address") if isinstance(o, dict) else None
        if isinstance(a, str) and _payload(a) and a not in outputs:
            outputs.append(a)
    return [a for a in outputs if a not in senders] or outputs, None


async def check_tx(chat: Chat, tx: str, limit: int = WALLET_LIMIT) -> Dict[str, Any]:
    """The check for up to limit addresses a transaction sent to."""
    found, error = await tx_receivers(chat, tx)
    if error:
        return {"ok": False, "error": error}
    return {**await _check_many(chat, found, limit), "tx": tx}


def _plural_addresses(n: int) -> str:
    return f"{n} address{'es' if n != 1 else ''}"


def _results_report(head: str, wallet: Dict[str, Any]) -> str:
    n = len(wallet["results"])
    head += f" (of {wallet['total']})." if wallet["total"] > n else "."
    blocks = [head]
    for r in wallet["results"]:
        blocks.append("\n".join([f"`{short_address(r['address'])}`", *schedule_lines(r), receipt_line(r)]))
    if not any(r["schedule"].get("thaws") for r in wallet["results"]):
        blocks.append(f"{'None of them has a' if n != 1 else 'It has no'} NIGHT allocation on the redemption portal.")
    return "\n\n".join(blocks)


def wallet_report(wallet: Dict[str, Any]) -> str:
    if not wallet["ok"]:
        return f"I couldn't check the rest of the wallet: {wallet['error']}."
    if not wallet["results"]:
        return "This wallet has no other addresses with any activity, so there's nothing more to check."
    n = len(wallet["results"])
    return _results_report(f"I checked {n} other address{'es' if n != 1 else ''} in this wallet", wallet)


def stake_report(wallet: Dict[str, Any]) -> str:
    if not wallet["ok"]:
        return f"I couldn't check that wallet: {wallet['error']}."
    if not wallet["results"]:
        return "That stake address has no addresses with any activity, so there's nothing to check."
    return _results_report(f"I checked {_plural_addresses(len(wallet['results']))} in that wallet", wallet)


def tx_report(result: Dict[str, Any]) -> str:
    if not result["ok"]:
        return f"I couldn't check that transaction: {result['error']}."
    if not result["results"]:
        return "That transaction didn't send anything to a Cardano address I can check."
    n, total = len(result["results"]), result["total"]
    head = f"That transaction (`{_short_tx(result['tx'])}`) sent to {_plural_addresses(total)}"
    head += f"; I checked the first {n}" if total > n else ""
    return _results_report(head, {**result, "total": n})


# ---------------------------------------------------------------- offers

ADDRESS_OFFER = ("Would you like me to check `{short}` on the Midnight redemption portal? I'll look at its "
                 "redemption (thaw) schedule and any NIGHT it has received. Reply **yes** and I'll check.")
WALLET_OFFER = ("Would you like me to check up to {limit} other addresses in this wallet for a NIGHT allocation? "
                "Reply **yes** and I'll check.")
STAKE_OFFER = ("Would you like me to check the addresses in the wallet with stake address `{short}` for a NIGHT "
               "allocation? I'll look at up to {limit} of them on the Midnight redemption portal. "
               "Reply **yes** and I'll check.")
TX_OFFER = ("Would you like me to check the address that transaction `{short}` sent to on the Midnight redemption "
            "portal? I'll look at its redemption (thaw) schedule and any NIGHT it has received. "
            "Reply **yes** and I'll check.")
OFFER_MARKER = "Reply **yes** and I'll check."
ADDRESS_HINT = ("The member's message contains a Cardano address. Don't say you've checked it or describe its "
                "balance, NIGHT or redemption status, and don't ask whether to check it: a question offering a "
                "redemption portal check is added after your reply.")
_MIXUP = (" If the member called it something else (for example their address), say in one short sentence what it "
          "actually is.")
STAKE_HINT = ("The member's message contains a stake address (stake1…), which stands for a whole wallet rather than "
              "one address. Don't say you've checked it or describe its balance, NIGHT or redemption status, and "
              "don't ask whether to check it: a question offering to check the wallet's addresses is added after "
              "your reply." + _MIXUP)
TX_HINT = ("The member's message contains a transaction hash, not an address. Don't say you've checked it or "
           "describe it, and don't ask whether to check it: a question offering to check the address it sent to "
           "is added after your reply." + _MIXUP)
BLOCK_HINT = ("The member's message contains a block hash (`{short}`), not an address or a transaction. A "
              "redemption portal check needs a Cardano payment address (addr1…) or a stake address (stake1…). "
              "If they meant it as one of those, say in one short sentence what it actually is and ask for "
              "their address.")
UNKNOWN_HASH_HINT = ("The member's message contains a 64-character hash (`{short}`), but GridScan has no "
                     "transaction or block with it, so it may be mistyped or from a testnet. Don't describe it; "
                     "ask them to check it, and for a redemption check, to send their wallet address (addr1…).")
BROKEN_HINT = ("The member's message contains `{short}`, which starts like a Cardano {kind} but isn't a valid "
               "one: a character is wrong or missing, or it was cut off. Don't look it up or guess the rest; ask "
               "them to copy it again in full.")
MAX_HASHES = 3


async def offer_for(text: str) -> tuple:
    """(offer or None, hint for the bot's answer) for a message, by what its identifiers really are: an
    address, then a stake address, then a transaction hash gets an offer; a block hash, an unknown hash
    or a mistyped or cut-off address gets only a hint. Hashes are looked up through GridScan Agent V2;
    when it can't answer, a hash gets neither."""
    if addresses := find_addresses(text):
        return address_offer(addresses[0]), ADDRESS_HINT
    if stakes := find_stake_addresses(text):
        return {"stage": "stake", "address": stakes[0]}, STAKE_HINT
    hints: List[str] = []
    if hashes := find_hashes(text)[:MAX_HASHES]:
        import agent_connection as agentconn
        r = await agentconn.identify(" ".join(hashes))
        kinds = {i.get("value"): i.get("kind") for i in r["identifiers"]} if r["ok"] else {}
        if tx := next((h for h in hashes if kinds.get(h) == "tx_hash"), None):
            return {"stage": "tx", "address": tx}, TX_HINT
        if block := next((h for h in hashes if kinds.get(h) == "block_hash"), None):
            hints.append(BLOCK_HINT.format(short=_short_tx(block)))
        elif r["ok"]:
            hints.append(UNKNOWN_HASH_HINT.format(short=_short_tx(hashes[0])))
        else:
            logger.warning(f"[redemption] couldn't identify a hash: {r.get('error')}")
    if broken := broken_identifiers(text):
        kind = "stake address" if broken[0].startswith("stake") else "address"
        hints.append(BROKEN_HINT.format(short=short_address(broken[0]), kind=kind))
    return None, " ".join(hints)
_YES = re.compile(r"^(y|ya|yes|yeah|yea|yep|yup|sure|ok|okay|k|please|pls|go|go ahead|do it|check|check it|"
                  r"yes please|yes pls|please do|sounds good|absolutely|of course|definitely)$")


def is_yes(text: str) -> bool:
    words = re.sub(r"[^a-z ]", " ", (text or "").lower()).split()
    return bool(words) and len(words) <= 4 and bool(_YES.match(" ".join(words)))


def offer_text(offer: Dict[str, Any]) -> str:
    if offer["stage"] == "address":
        return ADDRESS_OFFER.format(short=short_address(offer["address"]))
    if offer["stage"] == "stake":
        return STAKE_OFFER.format(short=short_address(offer["address"]), limit=WALLET_LIMIT)
    if offer["stage"] == "tx":
        return TX_OFFER.format(short=_short_tx(offer["address"]))
    return WALLET_OFFER.format(limit=WALLET_LIMIT)


def address_offer(address: str) -> Dict[str, Any]:
    return {"stage": "address", "address": address}


def wallet_offer(address: str) -> Optional[Dict[str, Any]]:
    return {"stage": "wallet", "address": address} if stake_address(address) else None


def offer_key(instance_id: str, channel_id: str, author_id: str) -> str:
    return f"{instance_id}:{channel_id}:{author_id}"


def expires_at(now: Optional[datetime] = None) -> str:
    return ((now or datetime.now(timezone.utc)) + OFFER_TTL).isoformat()
