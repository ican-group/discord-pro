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

Anything other than "yes" cancels an open offer, and the bot answers as usual. The address checks and
the readings are ported from zendesk-kb-agent's ticket_agent (addresses.py and onchain.py). Spec 058:
every GridScan read is a direct, read-only call through the agent (no model), read here in code, and the
results are written in code, so a model can't reword amounts or dates.

``tools`` arguments are ``async (tool, arguments) -> dict`` in agent_connection.call_tool's shape
(``ok``, ``data`` = {status_code, data, ...}, ``error``).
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

# Spec 058: one direct, read-only GridScan call through the agent (agent_connection.call_tool): no model.
Tools = Callable[[str, Dict[str, Any]], Awaitable[Dict[str, Any]]]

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

ADDRESS_TXS_TOOL = "gridscan_address_transactions_api_addresses_address_transactions"
TX_UTXOS_TOOL = "gridscan_tx_utxos_api_txs_hash_utxos"
ACCOUNT_ADDRESSES_TOOL = "gridscan_account_addresses_api_accounts_stake_address_addresses"
DETAIL_CONCURRENCY = 5                       # transaction details fetched at once
RETRY_STATUSES = {429, 502, 503, 504}        # GridScan busy or a query timed out: worth one more try
RETRY_DELAY = 1.5
_TX = re.compile(r"^[0-9a-f]{64}$")
_ADDRESS = re.compile(r"^[A-Za-z0-9_]{20,130}$")


async def _read(tools: Tools, tool: str, arguments: Dict[str, Any]) -> tuple:
    """(GridScan status, data, error) for one direct call; retried once if GridScan was busy. error is set
    only when the GridScan agent itself didn't answer."""
    for attempt in range(2):
        r = await tools(tool, arguments)
        if not r.get("ok"):
            return None, None, f"the GridScan agent didn't answer ({r.get('error') or 'failed'})"
        body = r.get("data") or {}
        status = body.get("status_code")
        if status not in RETRY_STATUSES or attempt:
            return status, body.get("data"), None
        await asyncio.sleep(RETRY_DELAY)


def _api_error(status, what: str) -> str:
    if status in (401, 403):
        return f"the GridScan API refused the request (HTTP {status})"
    if not isinstance(status, int) or status <= 0:
        return f"the GridScan API isn't reachable for the {what}"
    return f"the GridScan API returned HTTP {status} for the {what}"


def night_received(data, address: str, side: str = "outputs") -> Optional[int]:
    """Raw NIGHT units a transaction's outputs paid to address (0 when none); None when data isn't a
    transaction's UTxOs. side="inputs": the NIGHT the address spent in it."""
    if not isinstance(data, dict) or not isinstance(data.get(side), list):
        return None
    total = 0
    for o in data[side]:
        if not isinstance(o, dict) or not isinstance(o.get("amount"), list):
            return None
        if o.get("address") != address:
            continue
        for a in o["amount"]:
            if isinstance(a, dict) and a.get("unit") == NIGHT_UNIT:
                if not str(a.get("quantity", "")).isdigit():
                    return None
                total += int(a["quantity"])
    return total


async def night_receipt(tools: Tools, address: str) -> Dict[str, Any]:
    """The latest NIGHT receipt among the address's TX_WINDOW newest transactions, read in code:
    {"ok", "night", "error", "utxos"}. night is {"received": False} (plus "no_history" for an address
    never used) or {"received": True, "date", "amount", "tx", "receipts"}. utxos: each transaction's
    UTxOs by hash, so the receipt's source needs no second call."""
    status, rows, error = await _read(tools, ADDRESS_TXS_TOOL, {"address": address, "order": "desc", "count": TX_WINDOW})
    if error:
        return {"ok": False, "error": error}
    if status == 404:                          # a valid address GridScan has no record of: never used
        return {"ok": True, "night": {"received": False, "no_history": True}, "error": None, "utxos": {}}
    if status != 200:
        return {"ok": False, "error": _api_error(status, "transaction list")}
    if isinstance(rows, dict):
        rows = rows.get("data")
    txs = []
    for r in rows if isinstance(rows, list) else [None]:
        tx, when = (r.get("tx_hash"), r.get("block_time")) if isinstance(r, dict) else (None, None)
        if not (isinstance(tx, str) and _TX.match(tx)) or isinstance(when, bool) or not isinstance(when, int):
            return {"ok": False, "error": "the transaction list wasn't in the expected form"}
        txs.append((tx, when))
    limit = asyncio.Semaphore(DETAIL_CONCURRENCY)

    async def detail(tx: str) -> tuple:
        async with limit:
            return await _read(tools, TX_UTXOS_TOOL, {"hash": tx})
    answers = await asyncio.gather(*(detail(tx) for tx, _ in txs))
    utxos, receipts, sends = {}, [], []
    times = dict(txs)                                    # spec 062: for the redemption payouts' dates
    complete = len(txs) < TX_WINDOW                      # fewer than the window: the whole history was read
    for (tx, when), (status, data, error) in zip(txs, answers):
        if error:
            return {"ok": False, "error": error}
        if status != 200:
            return {"ok": False, "error": _api_error(status, "transaction details")}
        received = night_received(data, address)
        if received is None:
            return {"ok": False, "error": "a transaction's details weren't in the expected form"}
        utxos[tx] = data
        if received:
            receipts.append((when, tx, received))
        spent = night_received(data, address, "inputs")
        if spent and spent > received:                  # NIGHT left the address (net of change back to it)
            sends.append((when, tx, spent - received))
    sent = None
    if sends:                                           # spec 060: the latest NIGHT sent out, from the same reads
        when, tx, raw = max(sends, key=lambda r: r[0])
        sent = {"date": datetime.fromtimestamp(when, timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
                "amount": night_amount(raw), "tx": tx}
    extra = {"sent": sent} if sent else {}
    if not receipts:
        return {"ok": True, "night": {"received": False, **extra}, "error": None, "utxos": utxos,
                "times": times, "complete": complete}
    when, tx, raw = max(receipts, key=lambda r: r[0])   # the first of equals: the list is newest first
    date = datetime.fromtimestamp(when, timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    return {"ok": True, "error": None, "utxos": utxos, "times": times, "complete": complete,
            "night": {"received": True, "date": date, "amount": night_amount(raw), "tx": tx, "receipts": len(receipts),
                      **extra}}


async def tx_utxos(tools: Tools, tx: str) -> tuple:
    """(UTxOs, error) of one transaction."""
    status, data, error = await _read(tools, TX_UTXOS_TOOL, {"hash": tx})
    if error:
        return None, error
    if status != 200:
        return None, _api_error(status, "transaction")
    return data, None

NIGHT_UNIT = "0691b2fecca1ac4f53cb6dfb00b7013e561d1f34403b957cbb5af1fa4e49474854"
TX_WINDOW = 20


_TX = re.compile(r"^`?([0-9a-f]{64})`?$")
_ADDRESS = re.compile(r"^[A-Za-z0-9_]{20,130}$")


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


async def receipt_source(tools: Tools, address: str, tx: str, fetched=None) -> Dict[str, Any]:
    """Who spent NIGHT into the receipt tx, read from its UTxOs (fetched: already read by night_receipt)."""
    data = fetched
    if data is None:
        data, error = await tx_utxos(tools, tx)
        if error:
            return {"ok": False, "tx": tx, "error": error}
    parsed = parse_source(data, address, tx)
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

async def check_address(tools: Optional[Tools], address: str, client: Optional[httpx.AsyncClient] = None,
                        with_source: bool = True) -> Dict[str, Any]:
    """The redemption schedule, the latest NIGHT receipt and (with_source) where it came from.
    tools None: the GridScan agent isn't available, so only the schedule is checked."""
    unavailable = {"ok": False, "error": "the GridScan agent isn't set up"}
    schedule, receipt = await asyncio.gather(
        thaw_schedule(address, client),
        night_receipt(tools, address) if tools else asyncio.sleep(0, unavailable))
    utxos = receipt.pop("utxos", None) or {}
    times = receipt.pop("times", None) or {}
    complete = receipt.pop("complete", False)
    result = {"address": address, "schedule": schedule, "receipt": receipt}
    if receipt.get("ok"):
        result["payouts"] = redemption_payouts(utxos, times, address)
        result["complete"] = complete
    night = receipt.get("night") or {}
    if tools and with_source and night.get("received"):
        result["source"] = await receipt_source(tools, address, night["tx"], utxos.get(night["tx"]))
    return result


def _short_tx(tx: str) -> str:
    return f"{tx[:8]}…{tx[-4:]}"


_NIGHT_WORD = re.compile(r"\bnight\b", re.I)
_RECEIVE_WORD = re.compile(r"\b(receiv\w*|receipts?|got|get|arriv\w*|sent\s+to|deposit\w*|payouts?|paid)\b", re.I)


def asks_night_received(text: str) -> Optional[str]:
    """Spec 060: the one payment address in a question about whether it received NIGHT, else None."""
    addresses = find_addresses(text or "")
    if len(addresses) != 1:
        return None
    rest = (text or "").replace(addresses[0], " ")
    return addresses[0] if _NIGHT_WORD.search(rest) and _RECEIVE_WORD.search(rest) else None


def night_receipt_fact(receipt: Dict[str, Any], at: str) -> str:
    """Spec 060: the code-read receipt check as lookup data the reply model treats as authoritative. Empty when
    the check didn't work (the agent's answer stands)."""
    if not receipt.get("ok"):
        return ""
    night = receipt.get("night") or {}
    read = len(receipt.get("utxos") or {})
    span = f"all {read} of its transactions" if 0 < read < TX_WINDOW else f"its newest {TX_WINDOW} transactions"
    head = (f"VERIFIED NIGHT RECEIPT CHECK (read in code from {span} at {at}). "
            "This is authoritative for whether and when the address received NIGHT: if the agent's answer is vaguer "
            "or disagrees, use this. Give the amount, date and full transaction hash plainly.")
    if night.get("no_history"):
        body = "NIGHT received: none. The address has no transactions on chain (it has never been used)."
    elif not night.get("received"):
        body = f"NIGHT received: none in {span}."
    else:
        body = (f"Latest NIGHT received by this address: {night['amount']} on {night['date']} in transaction "
                f"{night['tx']}. Transactions in which it received NIGHT, of {span}: {night['receipts']}.")
    if sent := night.get("sent"):
        body += (f"\nLatest NIGHT sent out from this address: {sent['amount']} on {sent['date']} in transaction "
                 f"{sent['tx']}.")
    elif not night.get("no_history"):
        body += f"\nNIGHT sent out from this address: none in {span}."
    return f"{head}\n{body}"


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


# Spec 061: a skipped thaw isn't redeemed on its own. Its NIGHT rolls into the next thaw, and the redemption API
# reports that next thaw's amount with the skipped NIGHT included, so skipped amounts must never be added to the
# others (ticket 9670: 22,942 / 45,884 / 68,826 / 91,768 NIGHT, the last one confirmed and received in full).
REDEEMED_STATUSES = ("confirmed", "redeemed")


def _rolled_into(thaws: List[Dict[str, Any]]) -> Dict[int, Optional[Dict[str, Any]]]:
    """For each skipped thaw (by index), the next thaw, which its NIGHT rolled into (None when it's the last)."""
    return {i: (thaws[i + 1] if i + 1 < len(thaws) else None)
            for i, t in enumerate(thaws) if t["status"] == "skipped"}


def redemption_payouts(utxos: Dict[str, Any], times: Dict[str, int], address: str) -> List[Dict[str, Any]]:
    """Spec 062: the NIGHT receipts paid only from script addresses (what a redemption payout looks like), from
    the transactions already read: [{tx, raw, date}], newest first."""
    out = []
    for tx, data in utxos.items():
        raw = night_received(data, address)
        parsed = parse_source(data, address, tx) if raw else None
        kinds = {s["kind"] for s in (parsed or {}).get("senders", []) if s["kind"] != "self"}
        if kinds == {"script"}:
            when = times.get(tx) or 0
            out.append({"tx": tx, "raw": raw, "when": when,
                        "date": datetime.fromtimestamp(when, timezone.utc).strftime("%Y-%m-%d %H:%M UTC")})
    return sorted(out, key=lambda p: -p["when"])


def paid_skipped(result: Dict[str, Any]) -> Dict[int, Dict[str, Any]]:
    """Spec 062: skipped thaws (by index) that a payout the schedule doesn't list matches exactly (same amount, on
    or after the thaw's date): the portal says skipped, but the chain shows it redeemed (ticket 9665)."""
    thaws = (result.get("schedule") or {}).get("thaws") or []
    listed = {t["tx"] for t in thaws if t["tx"]}
    free = [p for p in result.get("payouts") or [] if p["tx"] not in listed]
    out: Dict[int, Dict[str, Any]] = {}
    for i, t in enumerate(thaws):
        if t["status"] != "skipped":
            continue
        match = next((p for p in free if p["raw"] == t["raw"] and p["date"][:10] >= t["date"]), None)
        if match:
            out[i] = match
            free.remove(match)
    return out


def redeemable_check(result: Dict[str, Any]) -> Optional[Dict[str, str]]:
    """Spec 062, the known portal issue: a thaw shown as redeemable that was already redeemed (claiming it then
    fails). {"state": "already_redeemed" | "not_paid_out", "text"}; None when no thaw is redeemable or the
    NIGHT receipts weren't read."""
    schedule = result.get("schedule") or {}
    if not schedule.get("ok") or not schedule.get("thaws") or "payouts" not in result:
        return None
    thaws = schedule["thaws"]
    rolled = _rolled_into(thaws)
    counted = [t for i, t in enumerate(thaws) if not (i in rolled and rolled[i] is not None)]
    redeemable = [t for t in counted if t["status"] == "redeemable"]
    if not redeemable:
        return None
    due, allocation = sum(t["raw"] for t in redeemable), sum(t["raw"] for t in counted)
    payouts = result["payouts"]
    paid = sum(p["raw"] for p in payouts)
    listed = {t["tx"] for t in thaws if t["tx"]}
    unlisted = [p for p in payouts if p["tx"] not in listed]
    head = f"The portal shows {night_amount(due)} as redeemable ({', '.join(t['date'] for t in redeemable)})"
    if paid and (paid >= allocation or sum(p["raw"] for p in unlisted) >= due):
        covers = f"the whole allocation of {night_amount(allocation)}" if paid >= allocation else "the redeemable amount"
        n = len(payouts)
        return {"state": "already_redeemed", "text": (
            f"⚠️ {head}, but this address has already received {night_amount(paid)} in {n} redemption "
            f"payout{'' if n == 1 else 's'}, which covers {covers}. This is a known portal issue: the portal can "
            "still show an allocation that has already been redeemed. The NIGHT is already at this address, so a "
            "manual redemption will fail and isn't needed.")}
    window = "its transactions" if result.get("complete") else f"its newest {TX_WINDOW} transactions"
    return {"state": "not_paid_out", "text": (
        f"{head}, and no redemption payout on chain covers it (payouts received in {window}: {night_amount(paid)}), "
        "so it still needs redeeming.")}


def schedule_summary(thaws: List[Dict[str, Any]], paid: Optional[Dict[int, Any]] = None) -> str:
    """The allocation worked out in code when a thaw rolled over, and whether anything is left to redeem.
    paid: skipped thaws the chain shows redeemed (spec 062), which aren't described as rolled over."""
    rolled = _rolled_into(thaws)
    counted = [t for i, t in enumerate(thaws) if not (i in rolled and rolled[i] is not None)]
    parts = []
    if len(counted) < len(thaws):
        rolled_over = [i for i in rolled if rolled[i] is not None and i not in (paid or {})]
        parts.append(("Skipped thaws aren't extra NIGHT: each one rolled into the next thaw. " if rolled_over else "")
                     + f"Allocation: {night_amount(sum(t['raw'] for t in counted))}.")
    if counted and all(t["status"] in REDEEMED_STATUSES for t in counted):
        parts.append("Nothing is left to redeem.")
    return " ".join(parts)


def schedule_lines(result: Dict[str, Any]) -> List[str]:
    schedule = result["schedule"]
    if not schedule["ok"]:
        return [f"Redemption schedule: not checked ({schedule['error']})."]
    if schedule.get("none_found") or not schedule["thaws"]:
        return ["Redemption schedule: the redemption portal has no thaws for this address."]
    latest = ((result.get("receipt") or {}).get("night") or {}).get("tx")
    thaws = schedule["thaws"]
    rolled = _rolled_into(thaws)
    paid = paid_skipped(result)
    lines = ["Redemption schedule (Midnight redemption portal):"]
    for i, t in enumerate(thaws):
        line = f"• {t['date']}: {t['amount']}, {t['status']}"
        if i in paid:
            line += (f" (but the chain shows it redeemed: {night_amount(paid[i]['raw'])}"
                     f" on {paid[i]['date']}, tx `{_short_tx(paid[i]['tx'])}`)")
        elif i in rolled:
            line += (f" (not redeemed separately: rolled into the {rolled[i]['date']} thaw, whose amount includes it)"
                     if rolled[i] else " (no later thaw listed)")
        if t["tx"]:
            line += f" (tx `{_short_tx(t['tx'])}`{', the latest NIGHT receipt' if t['tx'] == latest else ''})"
        lines.append(line)
    if summary := schedule_summary(thaws, paid):
        lines.append(summary)
    if check := redeemable_check(result):
        lines.append(check["text"])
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


async def wallet_addresses(tools: Tools, stake: str) -> tuple:
    """(addresses, error): the wallet's addresses, as the GridScan API lists them."""
    status, data, error = await _read(tools, ACCOUNT_ADDRESSES_TOOL, {"stake_address": stake})
    if error:
        return [], error
    if status == 404:
        return [], None                     # a valid stake address that has never been used
    if status != 200:
        return [], _api_error(status, "wallet's addresses")
    if isinstance(data, dict):
        data = data.get("data")
    if not isinstance(data, list):
        return [], "the wallet's addresses couldn't be read"
    out = []
    for row in data:
        a = row.get("address") if isinstance(row, dict) else row
        if isinstance(a, str) and a not in out:
            out.append(a)
    return out, None


async def _check_many(tools: Tools, addresses: List[str], limit: int) -> Dict[str, Any]:
    checked = addresses[:limit]
    async with httpx.AsyncClient(timeout=THAW_TIMEOUT) as client:
        results = list(await asyncio.gather(*(check_address(tools, a, client, with_source=False) for a in checked)))
    return {"ok": True, "total": len(addresses), "results": results}


async def check_wallet(tools: Tools, address: str, limit: int = WALLET_LIMIT) -> Dict[str, Any]:
    """The NIGHT receipt and redemption schedule of up to limit other addresses in the same wallet."""
    stake = stake_address(address)
    if not stake:
        return {"ok": False, "error": "this address has no stake key, so its wallet's other addresses can't be found"}
    found, error = await wallet_addresses(tools, stake)
    if error:
        return {"ok": False, "error": error}
    return await _check_many(tools, [a for a in found if a != address and _payload(a)], limit)


async def check_stake(tools: Tools, stake: str, limit: int = WALLET_LIMIT) -> Dict[str, Any]:
    """The same check for up to limit addresses of the wallet a stake address stands for."""
    found, error = await wallet_addresses(tools, stake)
    if error:
        return {"ok": False, "error": error}
    return await _check_many(tools, [a for a in found if _payload(a)], limit)


async def tx_receivers(tools: Tools, tx: str) -> tuple:
    """(addresses, error): the payment addresses a transaction sent to, leaving out change back to its
    own inputs (unless it only sent to them)."""
    data, error = await tx_utxos(tools, tx)
    if error:
        return [], error
    if not isinstance(data, dict) or not isinstance(data.get("outputs"), list):
        return [], "the transaction couldn't be read"
    senders = {i.get("address") for i in data.get("inputs") or [] if isinstance(i, dict)}
    outputs: List[str] = []
    for o in data["outputs"]:
        a = o.get("address") if isinstance(o, dict) else None
        if isinstance(a, str) and _payload(a) and a not in outputs:
            outputs.append(a)
    return [a for a in outputs if a not in senders] or outputs, None


async def check_tx(tools: Tools, tx: str, limit: int = WALLET_LIMIT) -> Dict[str, Any]:
    """The check for up to limit addresses a transaction sent to."""
    found, error = await tx_receivers(tools, tx)
    if error:
        return {"ok": False, "error": error}
    return {**await _check_many(tools, found, limit), "tx": tx}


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
# Spec 058: when the message also got a live GridScan lookup, the answer uses it for what was asked; the
# redemption check itself still waits for the member's yes.
_LOOKUP_WHAT = {"address": "a Cardano address",
                "stake": "a stake address (stake1…), which stands for a whole wallet rather than one address",
                "tx": "a transaction hash, not an address"}
LOOKUP_OFFER_HINT = ("The member's message contains {what}. Answer what they asked about it from the live lookup. "
                     "Don't describe NIGHT receipts, thaws or redemption status unless they asked about them, don't "
                     "say you've done a redemption portal check, and don't ask whether to do one: a question offering "
                     "one is added after your reply.")


def lookup_hint(offer: Dict[str, Any]) -> str:
    """The hint for an offer's message when a live lookup ran for it."""
    hint = LOOKUP_OFFER_HINT.format(what=_LOOKUP_WHAT.get(offer.get("stage"), _LOOKUP_WHAT["address"]))
    return hint + (_MIXUP if offer.get("stage") in ("stake", "tx") else "")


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
