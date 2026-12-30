"""Each workspace's own set of APIs for MARS (spec 065, section 3).

BridgeBot is the only store. A workspace's set is:
  - ready-made APIs: ids of APIs MARS offers (bot config ``mars_apis``), optionally with a key of the
    workspace's own for one (bot config ``mars_api_keys``: {api_id: {key_enc, key_last4}});
  - its own APIs: MongoDB ``workspace_apis``, one document per API (OpenAPI description, base URL, key).

The set has a version (bot config ``mars_apis_version``, a hash of everything MARS needs). Every lookup
sends it; when MARS doesn't hold that version it answers 409, and BridgeBot sends the set
(``mars_payload``) and retries once. Keys are stored encrypted (Fernet, key derived from JWT_SECRET with
its own label), decrypted only to send the set to MARS over loopback, and never returned or logged.

Pure helpers; server.py has the endpoints and the database calls.
"""
from __future__ import annotations

import asyncio
import base64
import hashlib
import hmac
import ipaddress
import json
import os
import re
import socket
from typing import Any, Dict, List, Optional
from urllib.parse import urlsplit

from cryptography.fernet import Fernet, InvalidToken

KB = "bridgebot_kb"
GRIDSCAN = "gridscan"
MIDNIGHT = "midnight"
NEW_WORKSPACE = [KB]                              # a new workspace starts with its own knowledge base, nothing else
BEFORE_SPEC_065 = [GRIDSCAN, KB, MIDNIGHT]        # what workspaces with lookups on used until now
MAX_APIS = 10
MAX_OPERATIONS = 100
MAX_DOCUMENT = 2 * 1024 * 1024
API_ID = re.compile(r"^[a-z][a-z0-9_]{0,30}$")
HEADER = re.compile(r"^[A-Za-z0-9-]{1,64}$")
# Ready-made APIs BridgeBot knows how to describe. Others MARS offers are shown by their MARS name.
READY_MADE_INFO = {
    GRIDSCAN: {"description": "Live Cardano mainnet data: addresses, transactions, blocks, stake, pools, assets, "
                              "governance and network status.", "takes_key": True},
    KB: {"description": "This workspace's own knowledge base: its documentation, FAQs and guides.", "takes_key": False,
         "workspace_key": True},   # BridgeBot issues the workspace's own key for it (kb.read, this workspace only)
    MIDNIGHT: {"description": "Midnight Glacier Drop: an address's NIGHT redemption (thaw) schedule.", "takes_key": False},
}


def _cipher() -> Fernet:
    secret = os.environ.get("JWT_SECRET", "")
    return Fernet(base64.urlsafe_b64encode(hmac.digest(secret.encode(), b"bridgebot/workspace-apis/v1", "sha256")))


def encrypt(key: str) -> str:
    return _cipher().encrypt(key.encode()).decode()


def decrypt(token: str) -> str:
    """The key, or "" when it can't be decrypted (JWT_SECRET changed): the API is then sent without one."""
    try:
        return _cipher().decrypt(token.encode()).decode()
    except (InvalidToken, ValueError):
        return ""


def last4(key: str) -> Optional[str]:
    return key[-4:] if key and len(key) >= 8 else None


# ─────────────────────────────── URLs ───────────────────────────────

def allowed_private_hosts() -> frozenset:
    raw = os.environ.get("MARS_ALLOWED_PRIVATE_HOSTS", "")
    return frozenset(h.strip().lower().rstrip(".") for h in raw.split(",") if h.strip())


def _private(ip: str) -> bool:
    try:
        a = ipaddress.ip_address(ip.split("%", 1)[0])
    except ValueError:
        return True
    if isinstance(a, ipaddress.IPv6Address) and a.ipv4_mapped:
        a = a.ipv4_mapped
    return not a.is_global or a.is_private or a.is_loopback or a.is_link_local or a.is_multicast or a.is_reserved


async def _resolve(host: str) -> List[str]:
    infos = await asyncio.get_running_loop().getaddrinfo(host, 443, type=socket.SOCK_STREAM)
    return list(dict.fromkeys(i[4][0] for i in infos))


async def check_url(url: str, field: str) -> str:
    """An https URL whose host is public (MARS checks again, and pins the address, on every call).
    Raises ValueError naming the field."""
    url = (url or "").strip()
    try:
        parts = urlsplit(url)
        host = (parts.hostname or "").lower().rstrip(".")
    except ValueError:
        raise ValueError(f"{field}: not a valid URL")
    if parts.scheme != "https":
        raise ValueError(f"{field}: only https:// URLs are allowed")
    if not host:
        raise ValueError(f"{field}: the URL has no host")
    if parts.username or parts.password:
        raise ValueError(f"{field}: user names and passwords in URLs are not allowed")
    if host in allowed_private_hosts():
        return url
    try:
        addresses = await _resolve(host)
    except OSError:
        raise ValueError(f"{field}: {host} could not be resolved")
    if not addresses or any(_private(a) for a in addresses):
        raise ValueError(f"{field}: {host} is a private or reserved address, which workspace APIs may not use")
    return url


# ─────────────────────────────── the set ───────────────────────────────

def ready_made(config: Optional[Dict[str, Any]]) -> List[str]:
    """The ready-made APIs this workspace uses."""
    ids = (config or {}).get("mars_apis")
    return [str(a) for a in ids] if isinstance(ids, list) else list(NEW_WORKSPACE)


def _key_fingerprint(enc: Optional[str]) -> Optional[str]:
    """Changes when a key changes, without the key itself (the decrypted key's hash)."""
    if not enc:
        return None
    k = decrypt(enc)
    return hashlib.sha256(k.encode()).hexdigest()[:16] if k else None


def version(config: Optional[Dict[str, Any]], apis: List[Dict[str, Any]]) -> str:
    """A hash of everything MARS gets for this workspace: any change gives a new version."""
    keys = (config or {}).get("mars_api_keys") or {}
    state = {
        "ready_made": ready_made(config),
        "ready_made_keys": {a: _key_fingerprint((keys.get(a) or {}).get("key_enc")) for a in sorted(keys)},
        "apis": [{**{k: a.get(k) for k in ("api_id", "name", "description", "base_url", "openapi_url", "auth_header",
                                            "auth_prefix", "operations", "auth_check", "enabled")},
                  "doc": hashlib.sha256((a.get("openapi_document") or "").encode()).hexdigest()[:16],
                  "key": _key_fingerprint(a.get("key_enc"))}
                 for a in sorted(apis, key=lambda x: x.get("api_id") or "")],
    }
    return hashlib.sha256(json.dumps(state, sort_keys=True, default=str).encode()).hexdigest()[:32]


def mars_payload(config: Optional[Dict[str, Any]], apis: List[Dict[str, Any]], set_version: str) -> Dict[str, Any]:
    """The body of MARS's PUT /api/workspaces/{ws}/apis, with the keys decrypted (for that call only)."""
    keys = (config or {}).get("mars_api_keys") or {}
    rm = []
    for a in ready_made(config):
        k = decrypt((keys.get(a) or {}).get("key_enc") or "")
        rm.append({"id": a, "key": k} if k else a)
    own = []
    for a in apis:
        if not a.get("enabled", True):
            continue
        item = {"id": a["api_id"], "name": a["name"], "description": a["description"], "base_url": a["base_url"],
                "openapi": {"url": a["openapi_url"]} if a.get("openapi_url") else {"document": a.get("openapi_document") or ""},
                "auth": {"header": a.get("auth_header") or "", "prefix": a.get("auth_prefix") or "",
                         "key": decrypt(a["key_enc"]) if a.get("key_enc") else ""},
                "operations": a.get("operations") or None}
        if a.get("auth_check"):
            item["auth_check"] = a["auth_check"]
        own.append(item)
    return {"version": set_version, "ready_made": rm, "apis": own}


def view(doc: Dict[str, Any]) -> Dict[str, Any]:
    """An API as the page shows it: never the key, and the uploaded description only by size."""
    out = {k: doc.get(k) for k in ("id", "api_id", "name", "description", "base_url", "openapi_url", "auth_header",
                                   "auth_prefix", "operations", "auth_check", "enabled", "created_by", "created_at",
                                   "updated_at")}
    out["key_set"] = bool(doc.get("key_enc"))
    out["key_last4"] = doc.get("key_last4")
    out["openapi_document_bytes"] = len((doc.get("openapi_document") or "").encode()) or None
    return out


def ready_made_view(api_id: str, mars_status: Dict[str, Any], config: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    """A ready-made API for the page: what MARS says about it and whether this workspace uses it."""
    loaded = (mars_status.get("apis") or {}).get(api_id) or {}
    gone = (mars_status.get("unavailable") or {}).get(api_id) or {}
    info = READY_MADE_INFO.get(api_id, {})
    key = ((config or {}).get("mars_api_keys") or {}).get(api_id) or {}
    return {"id": api_id, "name": loaded.get("name") or gone.get("name") or api_id,
            "description": info.get("description", ""), "loaded": bool(loaded.get("tools")),
            "tools": loaded.get("tools") or 0, "reason": gone.get("reason"),
            "in_use": api_id in ready_made(config), "takes_key": bool(info.get("takes_key")),
            "key_set": bool(key.get("key_enc")), "key_last4": key.get("key_last4"),
            "workspace_key": bool(info.get("workspace_key"))}


def suggest_id(name: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "_", (name or "").lower()).strip("_")
    s = re.sub(r"^[^a-z]+", "", s)[:31]
    return s or "api"
