"""MARS connection (specs 024, 065).

BridgeBot hands a bot's live lookups to MARS (Multi API Router Service, repo ntfreem/mars, formerly
"GridScan API Agent V2"): a separate service, part of BridgeBot's deployment (docker-compose.yml,
service "mars"), that gives a model the endpoints of its APIs as tools. It picks and chains the calls
and keeps its own per-session memory of addresses and hashes.

MARS's address is set by the server operator (``MARS_URL``, usually ``http://127.0.0.1:8099``; the
old name ``GRIDSCAN_AGENT_URL`` is still read). Workspaces can't enter a URL, so this connection can't
be pointed at another host on the server's network. MARS has no Anthropic key of its own: every chat
sends one (key_usage.lookup_key).

BridgeBot calls two of the agent's endpoints:
- ``GET /api/health``: whether it's up and how many endpoints (tools) it loaded;
- ``POST /api/chat``: ``{message, session_id}``, which returns ``{reply, tool_calls, raw_json}``.
  A message starting with ``/raw`` makes the agent return each API response it fetched in
  ``raw_json``, taken from the API call itself rather than written by its model.

Pure helpers plus two small HTTP calls.
"""
from __future__ import annotations

import json
import logging
import os
import re
import time
from typing import Any, Dict, List, Mapping, Optional

import httpx

logger = logging.getLogger("bridgebot.mars")

KIND = "gridscan_agent"           # stored identifier (integration kind); kept so no data migration is needed
DEFAULT_NAME = "MARS"
# The knowledge base's API id in MARS. Before MARS spec 001 step 3 it was "cardano_kb": old log rows and
# older MARS versions still use it, so both are read.
KB = "bridgebot_kb"
KB_IDS = (KB, "cardano_kb")


def kb_id(api: str) -> str:
    """An API id with the knowledge base's old id read as the new one."""
    return KB if api in KB_IDS else api


CHAT_TIMEOUT = 150.0            # the agent may chain several API calls and model turns
HEALTH_TIMEOUT = 10.0
# The agent cuts any single API response at 50,000 characters and appends this marker (agent.py).
AGENT_TRUNCATION_MARKER = "\n... (truncated)"
AGENT_TRUNCATION_LIMIT = 50000
# Discord: each message must stay under 2,000 characters, with room for a mention.
DISCORD_PART_CHARS = 1750
# Up to this many messages per payload are posted inline; a longer payload is attached as a file
# (complete), with a message saying so. Nothing is cut without saying so.
DISCORD_INLINE_MAX_PARTS = 10


_warned_old_names: set = set()


def _setting(name: str, old: str) -> str:
    """A MARS setting, or its pre-spec-065 name (with a warning, once)."""
    value = (os.environ.get(name) or "").strip()
    if value:
        return value
    value = (os.environ.get(old) or "").strip()
    if value and old not in _warned_old_names:
        _warned_old_names.add(old)
        logger.warning(f"{old} is deprecated: rename it to {name} in BridgeBot's backend .env")
    return value


def agent_url() -> str:
    """The operator-configured MARS address, without a trailing slash, or '' when not set."""
    return _setting("MARS_URL", "GRIDSCAN_AGENT_URL").rstrip("/")


def agent_token() -> str:
    """BridgeBot's key for MARS (X-API-Key), or ''."""
    return _setting("MARS_TOKEN", "GRIDSCAN_AGENT_TOKEN")


def _headers(workspace: Optional[str] = None) -> Dict[str, str]:
    token = agent_token()
    # MARS checks X-API-Key (its AGENT_API_KEY or, with per-application keys, BridgeBot's own
    # key); Bearer is kept for anything that expects it. X-Workspace-Id names the workspace the request
    # is for: the agent checks the key may act for it and limits knowledge and sessions to it.
    h = {"Authorization": f"Bearer {token}", "X-API-Key": token} if token else {}
    if workspace:
        h["X-Workspace-Id"] = str(workspace)
    return h


def retrieval_backend() -> str:
    """Where bot answers get their knowledge: "v2" (MARS, which searches the Cardano
    Knowledge Base with the limits of BridgeBot's key) or "paradedb" (the previous direct search, kept
    for rollback). Set by the operator: KB_RETRIEVAL_BACKEND."""
    return "v2" if (os.environ.get("KB_RETRIEVAL_BACKEND") or "").strip().lower() == "v2" else "paradedb"


def session_id(instance_id: str, conversation: str) -> str:
    """A stable agent session per bot and conversation. Discord conversations are
    ``discord:<user>:<channel>``, so each user in each channel of each bot has its own memory."""
    return f"bridgebot:{instance_id}:{conversation}"


# ─────────────────────────────── raw JSON requests ───────────────────────────────

_RAW_PATTERNS = [
    r"^\s*/raw\b",
    r"\braw\b(?:\W+\w+){0,3}?\W+(?:json|response|responses|payload|data|output|result)\b",
    r"\b(?:exact|full|complete|entire|whole|unmodified|unedited|original|actual)\b(?:\W+\w+){0,2}?\W+"
    r"(?:json|api\s+response|response\s+json|payload)\b",
    r"\b(?:show|give|send|display|print|dump|paste|post|return)\b(?:\W+(?:me|us|the|its|it|this|that|api))*\W+json\b",
    r"\bjson\s+(?:payload|response|dump)\b",
    r"\b(?:api|json)\s+(?:payload|response)\s+(?:as\s+is|unchanged|verbatim)\b",
    r"\bverbatim\b",
]
_RAW_RE = re.compile("|".join(f"(?:{p})" for p in _RAW_PATTERNS), re.IGNORECASE)


def wants_raw(text: str) -> bool:
    """Whether the user asks for the API's own JSON rather than an answer written from it.
    "Reply with one JSON code block containing txHash and lovelace" is a formatted answer, not raw."""
    return bool(_RAW_RE.search(text or ""))


_FRESH_RE = re.compile(r"\b(?:look\s*up|lookup|fetch|refresh|fresh|re-?run|re-?check|query|current|latest|right\s+now|again)\b",
                       re.IGNORECASE)


def wants_fresh(text: str) -> bool:
    """The user explicitly asks for a lookup ("look up transaction …", "check it again"), so an
    answer from the agent's memory isn't enough."""
    return bool(_FRESH_RE.search(text or ""))


def agent_message(text: str, raw: bool, refetch: bool = False) -> str:
    """The message for the agent. ``refetch``: a raw request the agent answered from memory (its model
    wrote the JSON); ask once more for the API response itself."""
    text = (text or "").strip()
    if raw and text.lower().startswith("/raw"):
        text = text[4:].strip()
    if refetch:
        text = f"Call the API again now and return its response; don't reuse earlier results. {text}"
    return f"/raw {text}" if raw else text


# ─────────────────────────────── HTTP ───────────────────────────────

async def health(base: Optional[str] = None) -> Dict[str, Any]:
    """``{ok, http_status, duration_ms, tools_loaded, kb_tools, initialized, message}``.

    ``tools_loaded`` counts Gridscan API endpoints. A V2 agent that also has the Cardano Knowledge Base
    reports each API's count under ``apis`` (its top-level ``tools_loaded`` counts both); ``kb_tools`` is
    the Knowledge Base's count, None for an agent without it."""
    base = base or agent_url()
    t0 = time.monotonic()
    out: Dict[str, Any] = {"ok": False, "http_status": None, "tools_loaded": None, "kb_tools": None, "initialized": None,
                           "message": ""}
    try:
        async with httpx.AsyncClient(timeout=HEALTH_TIMEOUT, follow_redirects=False) as client:
            r = await client.get(f"{base}/api/health", headers=_headers())
        out["http_status"] = r.status_code
        data = r.json() if r.headers.get("content-type", "").startswith("application/json") else {}
        apis = data.get("apis") if isinstance(data.get("apis"), dict) else {}
        count = lambda api: (apis.get(api) or {}).get("tools") if isinstance(apis.get(api), dict) else None  # noqa: E731
        out["tools_loaded"] = count("gridscan") if isinstance(count("gridscan"), int) else data.get("tools_loaded")
        kb = next((count(a) for a in KB_IDS if isinstance(count(a), int) and count(a) > 0), None)
        out["kb_tools"] = kb
        out["initialized"] = data.get("initialized")
        out["ok"] = r.status_code == 200 and data.get("status") == "ok"
        out["message"] = "Agent is up" if out["ok"] else f"Unexpected answer (HTTP {r.status_code})"
    except httpx.TimeoutException:
        out["message"] = "Timed out"
    except httpx.HTTPError as exc:
        out["message"] = f"Can't connect ({type(exc).__name__})"
    except ValueError:
        out["message"] = "The answer wasn't JSON"
    out["duration_ms"] = int((time.monotonic() - t0) * 1000)
    return out


async def chat(message: str, session: str, base: Optional[str] = None, timeout: float = CHAT_TIMEOUT,
               api_key: Optional[str] = None, workspace: Optional[str] = None,
               model: Optional[str] = None, workspace_apis_version: Optional[str] = None) -> Dict[str, Any]:
    """POST /api/chat. Returns the agent's JSON plus ``ok``, ``http_status``, ``duration_ms`` and
    ``error`` (a short reason when not ok). ``api_key``: the workspace's API Integrations key (spec
    033), else the workspace key, else the server key (key_usage.lookup_key): MARS has none of its own."""
    base = base or agent_url()
    t0 = time.monotonic()
    out: Dict[str, Any] = {"ok": False, "http_status": None, "error": "", "reply": "", "tool_calls": [], "raw_json": None}
    try:
        async with httpx.AsyncClient(timeout=timeout, follow_redirects=False) as client:
            body = {"message": message, "session_id": session, **({"api_key": api_key} if api_key else {}),
                    **({"model": model} if model else {}),  # spec 057: else the agent's own model
                    # spec 065: the workspace's set of APIs; MARS answers 409 when it doesn't hold this version
                    **({"workspace_apis_version": workspace_apis_version} if workspace_apis_version else {})}
            r = await client.post(f"{base}/api/chat", json=body, headers=_headers(workspace))
        out["http_status"] = r.status_code
        if r.status_code != 200:
            detail = ""
            try:
                detail = _detail(r.json())
            except ValueError:
                pass
            out["error"] = f"HTTP {r.status_code}" + (f": {detail}" if detail else "")
            out["outdated"] = r.status_code == 409 and detail == "workspace_apis_outdated"
        else:
            data = r.json()
            out.update(reply=data.get("reply") or "", tool_calls=data.get("tool_calls") or [],
                       raw_json=data.get("raw_json"), tokens_used=data.get("tokens_used") or {},
                       model=data.get("model"), key_source=data.get("key_source"),
                       apis_used=data.get("apis_used"), evidence=data.get("evidence") or [],
                       ok=True)   # apis_used None: a V1 agent, which only has Gridscan
            if (out["reply"] or "").startswith("LLM error:"):     # the agent reports its own model failures this way
                out["ok"], out["error"] = False, "the agent's model call failed"
    except httpx.TimeoutException:
        out["error"] = "timed out"
    except httpx.HTTPError as exc:
        out["error"] = f"can't connect ({type(exc).__name__})"
    except ValueError:
        out["error"] = "the answer wasn't JSON"
    out["duration_ms"] = int((time.monotonic() - t0) * 1000)
    return out


def _detail(data: Any) -> str:
    """MARS's error detail: a text, or {api, field, message} for a refused workspace set."""
    d = data.get("detail") if isinstance(data, dict) else None
    if isinstance(d, dict):
        where = " ".join(str(x) for x in (d.get("api"), d.get("field")) if x)
        return (f"{where}: " if where else "") + str(d.get("message") or "")[:200]
    return str(d or "")[:200]


async def _get_json(path: str, workspace: Optional[str], timeout: float, method: str = "GET",
                    body: Optional[dict] = None, base: Optional[str] = None) -> Dict[str, Any]:
    """One JSON call to the agent: ``{ok, http_status, data, error, duration_ms}``."""
    base = base or agent_url()
    t0 = time.monotonic()
    out: Dict[str, Any] = {"ok": False, "http_status": None, "data": None, "error": ""}
    if not base:
        out.update(error="MARS_URL isn't set on this server", duration_ms=0)
        return out
    try:
        async with httpx.AsyncClient(timeout=timeout, follow_redirects=False) as client:
            r = await client.request(method, f"{base}{path}", json=body, headers=_headers(workspace))
        out["http_status"] = r.status_code
        data = r.json() if r.headers.get("content-type", "").startswith("application/json") else None
        if r.status_code == 200 and isinstance(data, dict):
            out.update(ok=True, data=data)
        else:
            detail = _detail(data)
            out["error"] = f"HTTP {r.status_code}" + (f": {detail}" if detail else "")
            if isinstance(data, dict) and isinstance(data.get("detail"), dict):
                out["field"] = data["detail"].get("field")
                out["api"] = data["detail"].get("api")
    except httpx.TimeoutException:
        out["error"] = "timed out"
    except httpx.HTTPError as exc:
        out["error"] = f"can't connect ({type(exc).__name__})"
    except ValueError:
        out["error"] = "the answer wasn't JSON"
    out["duration_ms"] = int((time.monotonic() - t0) * 1000)
    return out


SET_TIMEOUT = 60.0      # loading a set fetches each API's description and checks it


async def put_workspace_apis(workspace: str, payload: Dict[str, Any]) -> Dict[str, Any]:
    """Send a workspace's whole set of APIs to MARS (PUT /api/workspaces/{ws}/apis). ``data``:
    {version, loaded: {id: tools}, unavailable: {id: reason}}. The payload holds keys: never log it."""
    return await _get_json(f"/api/workspaces/{workspace}/apis", workspace, SET_TIMEOUT, "PUT", payload)


async def get_workspace_apis(workspace: str) -> Dict[str, Any]:
    """The set MARS holds for a workspace: {version, ready_made, apis: {id: {name, tools, healthy, reason, ...}}}."""
    return await _get_json(f"/api/workspaces/{workspace}/apis", workspace, HEALTH_TIMEOUT)


async def delete_workspace_apis(workspace: str) -> Dict[str, Any]:
    """MARS forgets a workspace's set (the workspace was deleted)."""
    return await _get_json(f"/api/workspaces/{workspace}/apis", workspace, HEALTH_TIMEOUT, "DELETE")


async def openapi_preview(base_url: str, openapi: Dict[str, Any]) -> Dict[str, Any]:
    """The operations in an OpenAPI description, read by MARS with its safety rules (nothing is stored)."""
    return await _get_json("/api/openapi/preview", None, SET_TIMEOUT, "POST", {"base_url": base_url, "openapi": openapi})


EVIDENCE_TIMEOUT = 30.0
TOOL_TIMEOUT = 20.0


async def call_tool(tool: str, arguments: Dict[str, Any], workspace: Optional[str] = None,
                    timeout: float = TOOL_TIMEOUT) -> Dict[str, Any]:
    """One read-only GridScan or Midnight lookup through MARS without the model
    (POST /api/tools/{tool}/call). ``data`` is V2's answer: {success, status_code, data, ...}."""
    return await _get_json(f"/api/tools/{tool}/call", workspace, timeout, "POST", {"arguments": arguments})


IDENTIFY_TIMEOUT = 10.0


async def identify(text: str, workspace: Optional[str] = None, timeout: float = IDENTIFY_TIMEOUT) -> Dict[str, Any]:
    """What each Cardano identifier in text really is, from MARS (POST /api/identify): the agent
    checks prefixes and checksums and looks a 64-hex hash up to tell a transaction from a block. No model.
    ``{ok, identifiers: [{value, kind, valid, problem, label, details}], error}``."""
    r = await _get_json("/api/identify", workspace, timeout, "POST", {"text": (text or "")[:4000]})
    found = (r.get("data") or {}).get("identifiers")
    ok = bool(r["ok"]) and isinstance(found, list)
    return {"ok": ok, "identifiers": [i for i in found if isinstance(i, dict)] if ok else [], "error": r["error"]}


async def evidence(query: str, workspace: str, limit: int = 12, groups: Optional[List[str]] = None) -> Dict[str, Any]:
    """Knowledge for a bot answer from MARS (POST /api/evidence): the agent chooses the
    search, limited to the workspace and the knowledge classes BridgeBot's key may see.
    ``{ok, hits, knowledge_available, error, duration_ms}``; nothing is searched anywhere else."""
    body = {"query": (query or "")[:1000], "limit": limit, **({"groups": groups} if groups else {})}
    r = await _get_json("/api/evidence", workspace, EVIDENCE_TIMEOUT, "POST", body)
    data = r.get("data") or {}
    hits: List[Dict[str, Any]] = []
    for g in (data.get("groups") or {}).values():
        hits.extend(h for h in g if isinstance(h, dict))
    errors = data.get("errors") or {}
    ok = bool(r["ok"]) and not (errors and not hits)
    return {"ok": ok, "hits": hits, "knowledge_available": data.get("knowledge_available"),
            "error": r["error"] or ("; ".join(str((e or {}).get("message"))[:120] for e in errors.values()) if errors else ""),
            "http_status": r["http_status"], "duration_ms": r["duration_ms"]}


async def service_status(workspace: Optional[str] = None, deep: bool = False, timeout: float = HEALTH_TIMEOUT) -> Dict[str, Any]:
    """GET /api/status: version, tool counts per API and their state; with deep, the agent also checks
    each upstream API and its own credentials for it (no knowledge or chain data is returned)."""
    return await _get_json(f"/api/status{'?deep=true' if deep else ''}", workspace, 30.0 if deep else timeout)


async def whoami(workspace: Optional[str] = None) -> Dict[str, Any]:
    """GET /api/caller: which application the agent takes BridgeBot's key for, and its limits."""
    return await _get_json("/api/caller", workspace, HEALTH_TIMEOUT)


def lookup_kind(apis: List[str]) -> str:
    """blockchain, knowledge, combined or none, from the APIs an answer's evidence came from."""
    s = {kb_id(a) for a in apis or [] if a and a != "unknown"}
    if len(s) > 1:
        return "combined"
    if not s:
        return "none"
    a = next(iter(s))
    return "blockchain" if a == "gridscan" else "knowledge" if a == KB else "api"


# ─────────────────────────────── results ───────────────────────────────

def call_summary(tool_calls: List[Mapping[str, Any]]) -> List[Dict[str, Any]]:
    """The agent's API calls without their arguments or full paths (no addresses or hashes): for
    the activity log and the prompt."""
    return [{"tool": str(c.get("tool") or "?")[:120], "api": _api_of(c.get("tool"), c.get("api_id")),
             "status": c.get("status_code"), "ok": bool(c.get("success")), "ms": c.get("duration_ms")}
            for c in tool_calls or []]


_FULL_ID = re.compile(r"(?:addr1|stake1|pool1|drep(?:_script)?1)[a-z0-9]{50,110}|[0-9a-f]{64}")


def looked_up_ids(tool_calls: List[Mapping[str, Any]]) -> List[str]:
    """Full identifiers the agent's successful calls were made with ("tx_utxos: hash=43ab…92b"), so
    the bot can write them in full even when the agent's answer shortened them. Prompt only, never
    logged."""
    out: List[str] = []
    for c in tool_calls or []:
        if not c.get("success") or not isinstance(c.get("arguments"), Mapping):
            continue
        for k, v in c["arguments"].items():
            if isinstance(v, str) and _FULL_ID.fullmatch(v.strip()):
                line = f"{str(c.get('tool') or '?')[:120]}: {str(k)[:40]}={v.strip()}"
                if line not in out:
                    out.append(line)
    return out[:20]


def payload_text(data: Any) -> Dict[str, Any]:
    """The payload as text exactly as the agent returned it, and whether the agent cut it.

    The agent passes each API response on as indented JSON; when it's over 50,000 characters it
    cuts it and adds a marker, so it no longer parses and arrives here as a string."""
    if isinstance(data, str):
        cut = data.endswith(AGENT_TRUNCATION_MARKER.strip()) or len(data) >= AGENT_TRUNCATION_LIMIT
        return {"text": data, "agent_truncated": cut, "is_json": False}
    return {"text": json.dumps(data, indent=2, ensure_ascii=False, default=str), "agent_truncated": False, "is_json": True}


def _fence_safe(text: str) -> str:
    # A backtick inside a string would end the Discord code block. "`" is the same JSON value.
    return text.replace("`", "\\u0060")


def _split(text: str, size: int) -> List[str]:
    parts = []
    while len(text) > size:
        end = text.rfind("\n", 0, size) + 1 or size
        parts.append(text[:end])
        text = text[end:]
    parts.append(text)
    return parts


def _label(item: Mapping[str, Any]) -> str:
    return str(item.get("tool") or "API response")


def raw_discord(raw_json: List[Mapping[str, Any]], *, at: str) -> Dict[str, Any]:
    """Discord messages for raw payloads: ``{messages, files}``.

    Each payload is posted exactly as received, split at line breaks into fenced parts labelled
    "part i/n". A payload that would need more than DISCORD_INLINE_MAX_PARTS messages is attached
    as a .json file instead, complete, with a message giving its size. If the agent itself cut a
    payload, the heading says so."""
    messages: List[str] = []
    files: List[Dict[str, Any]] = []
    total = len(raw_json)
    for n, item in enumerate(raw_json, 1):
        p = payload_text(item.get("data"))
        text = p["text"]
        which = f" ({n} of {total})" if total > 1 else ""
        head = (f"**Raw API response{which}** · `{_label(item)}` via MARS · fresh at {at} · "
                f"{len(text):,} characters, unmodified")
        if p["agent_truncated"]:
            head += ("\n⚠️ MARS cut this response at 50,000 characters before passing it on, so it "
                     "is incomplete (and not valid JSON). Ask for a narrower query, such as fewer results per page.")
        parts = _split(_fence_safe(text), DISCORD_PART_CHARS)
        if len(parts) > DISCORD_INLINE_MAX_PARTS:
            name = re.sub(r"[^A-Za-z0-9_.-]+", "-", _label(item))[:80].strip("-") or "response"
            files.append({"filename": f"{name}.json", "content": text.encode("utf-8")})
            messages.append(f"{head}\nToo long to post inline ({len(parts)} messages), so the complete response "
                            f"is attached as `{name}.json`.")
            continue
        for i, part in enumerate(parts, 1):
            label = head if i == 1 else ""
            if len(parts) > 1:
                label = f"{label}\nPart {i}/{len(parts)}" if label else f"Part {i}/{len(parts)}"
            messages.append(f"{label}\n```json\n{part}\n```")
    return {"messages": messages, "files": files}


def raw_text(raw_json: List[Mapping[str, Any]], *, at: str, markdown: bool) -> str:
    """Raw payloads for web chat (plain text) or the external API (Markdown), complete."""
    out = []
    total = len(raw_json)
    for n, item in enumerate(raw_json, 1):
        p = payload_text(item.get("data"))
        which = f" ({n} of {total})" if total > 1 else ""
        head = f"Raw API response{which}: {_label(item)} via MARS, fresh at {at}, {len(p['text']):,} characters, unmodified"
        if p["agent_truncated"]:
            head += (". MARS cut this response at 50,000 characters before passing it on, so it is "
                     "incomplete (and not valid JSON)")
        out.append(f"{head}\n```json\n{p['text']}\n```" if markdown else f"{head}\n{p['text']}")
    return "\n\n".join(out)


def no_payload_reply(result: Mapping[str, Any]) -> str:
    """A raw request where the agent made no API call (or none succeeded)."""
    calls = result.get("tool_calls") or []
    if calls:
        failed = ", ".join(f"{c.get('tool')} (HTTP {c.get('status_code')})" for c in calls[:3])
        return f"MARS's API call failed, so there's no response to show: {failed}."
    msg = "MARS didn't call the API for this message, so there's no raw response to show."
    reply = (result.get("reply") or "").strip()
    # A short question back (which address?) is useful. JSON the agent's model wrote from memory is not
    # an API response, so it is never shown as one.
    if reply and "```" not in reply and "{" not in reply:
        msg += f" MARS said: {reply[:600]}"
    else:
        msg += " Ask again with the address or hash, for example \"show me the raw JSON for transaction <hash>\"."
    return msg


def workspace_capability_note(apis: List[Mapping[str, Any]]) -> str:
    """What the bot may look up, from the workspace's set of APIs (spec 065): [{id, name, description}]."""
    if not apis:
        return ("Lookups go through MARS, but this workspace has no APIs set up for it, so there is nothing to "
                "look up live.")
    lines = [f"- {a.get('name') or a['id']}: {(a.get('description') or '').strip()[:300]}" for a in apis]
    return ("Lookups go through MARS, which can use these APIs for this workspace:\n" + "\n".join(lines) +
            "\nIt remembers what it looked up earlier in this conversation. Users can also ask for the raw JSON "
            "of a lookup.")


def capability_note(tools_loaded: Optional[int], kb_tools: Optional[int] = None) -> str:
    n = f"all {tools_loaded}" if tools_loaded else "all of its"
    kb = ("" if not kb_tools else
          " It can also search the Cardano Knowledge Base (Cardano documentation such as CIPs, guides and FAQs). "
          "That is reference documentation, not live chain data: only the Gridscan API gives current on-chain "
          "figures.")
    return ("Lookups go through MARS, which can call " + n + " Gridscan API endpoints for Cardano "
            "mainnet: addresses and their UTxOs and transactions, stake accounts and rewards, transactions, "
            "blocks, pools, epochs, assets, metadata, governance (DReps, proposals, committee) and network "
            "status." + kb + " It remembers the addresses and hashes from earlier in this conversation, so the "
            "user can say \"that transaction\" or \"this address\". Users can also ask for the raw JSON of a lookup.")


# MARS prefixes each tool with its API (gridscan_…, bridgebot_kb_…); a V1 agent's tools are all Gridscan.
_SOURCES = {"gridscan": "Gridscan API, Cardano mainnet",
            KB: "Knowledge Base: documentation, not live chain data"}


def _api_of(tool: str, api_id: Optional[str] = None) -> str:
    """The API a call went to: MARS names it (api_id); older agents only by the tool's prefix."""
    if api_id and api_id != "unknown":
        return kb_id(str(api_id))
    t = str(tool)
    return KB if any(t.startswith(f"{a}_") for a in KB_IDS) else "gridscan"


def _source_label(api: str, names: Optional[Mapping[str, str]] = None) -> str:
    """How a source is named in the prompt: the known APIs' fixed wording, else the API's name."""
    return _SOURCES.get(api) or (names or {}).get(api) or api


def sources(result: Mapping[str, Any]) -> Dict[str, List[str]]:
    """``{"used": [...], "unavailable": [...]}``: the APIs this answer's evidence came from (at least one
    successful call) and those that were called but returned nothing (every call failed). With no calls
    (an answer from earlier lookups) the agent's ``apis_used`` says which APIs it drew on; an agent that
    doesn't report it only has the Gridscan API."""
    calls = result.get("tool_calls") or []
    apis_used = [kb_id(a) for a in result.get("apis_used") or [] if a and a != "unknown"] \
        if isinstance(result.get("apis_used"), list) else None
    if not calls and apis_used == [] and result.get("ok"):
        return {"used": [], "unavailable": []}        # MARS answering from earlier lookups
    if calls:
        ok = {_api_of(c.get("tool"), c.get("api_id")) for c in calls if c.get("success")}
        tried = {_api_of(c.get("tool"), c.get("api_id")) for c in calls}
        used, unavailable = ok, tried - ok
    else:
        used, unavailable = set(apis_used or []), set()
    if not used and not unavailable:
        used = {"gridscan"}                           # a V1 agent: Gridscan only

    def ordered(s):                                   # the known APIs first, then the others by id
        return [a for a in _SOURCES if a in s] + sorted(a for a in s if a not in _SOURCES)
    return {"used": ordered(used), "unavailable": ordered(unavailable)}


def _names(apis: List[str], names: Optional[Mapping[str, str]] = None) -> str:
    fixed = {"gridscan": "Gridscan API", KB: "Knowledge Base"}
    return " and ".join(fixed.get(a) or (names or {}).get(a) or a for a in apis)


def source_line(result: Mapping[str, Any]) -> str:
    src = sources(result)
    names = result.get("api_names") or {}
    if not src["used"] and KB in src["unavailable"]:
        return "Source: MARS (no data retrieved: " + _names(src["unavailable"], names) + " unavailable)"
    used = src["used"] or src["unavailable"]
    if not used:
        return "Source: MARS (earlier lookups in this conversation)"
    return "Source: MARS (" + "; ".join(_source_label(a, names) for a in used) + ")"


def _call_outcome(c: Mapping[str, Any]) -> str:
    """How one call ended, for the prompt. A call the agent counts as answered despite a non-2xx code (no thaws
    for the address, an address that was never used) is shown as an answer: "HTTP 400" reads as a failure."""
    status = c.get("status")
    if c.get("ok") and isinstance(status, int) and not 200 <= status < 300:
        return "answered (nothing on record; see the agent's answer)"
    return f"HTTP {status}"


def lookup_block(result: Mapping[str, Any], *, at: str, reply_format: str) -> str:
    """What the bot's prompt receives for an agent lookup: the calls it made and its answer."""
    calls = call_summary(result.get("tool_calls") or [])
    lines = [source_line(result)]
    if not result.get("ok"):
        lines += [f"Status: lookup unavailable (MARS: {result.get('error') or 'no answer'})",
                  f"Reply format: {reply_format}"]
        return "\n".join(lines)
    if not calls:
        lines += ["Status: no fresh API call for this message. MARS answered from earlier lookups in "
                  "this conversation (real data, but not refreshed now); if you use its figures, say they are from "
                  "the earlier lookup. If it is asking for something (an address, a hash), pass that question on.",
                  f"Reply format: {reply_format}",
                  "AGENT ANSWER (from earlier lookups in this conversation; use its figures, addresses, hashes and "
                  "units exactly):",
                  (result.get("reply") or "").strip()[:12000]]
        return "\n".join(lines)
    ok = [c for c in calls if c["ok"]]
    status = "ok" if ok and len(ok) == len(calls) else ("partly failed" if ok else "lookup unavailable")
    ids = looked_up_ids(result.get("tool_calls") or [])
    lines += [f"Status: {status} (fresh lookup at {at})",
              "API calls: " + "; ".join(f"{c['tool']} → {_call_outcome(c)}" for c in calls)]
    if KB in sources(result)["used"]:
        lines.append("Documentation: Knowledge Base entries (FAQs, guides) can be out of date. Give distribution or "
                     "claim instructions, eligibility, deadlines, fees, portals and procedures as what the named "
                     "entry says, not as verified current information, and keep the agent's advice to confirm them "
                     "with the official current source.")
    down = sources(result)["unavailable"]
    if down and (ok or KB in down):
        lines.append(f"Unavailable: {_names(down, result.get('api_names'))} (every call to it failed). The parts of the answer that needed it "
                     "were not looked up: say so. Anything the agent gives there as general background is not "
                     "retrieved evidence; don't cite documents or sources for it and don't present it as checked.")
    if ids:
        lines.append("Looked up (full values): " + "; ".join(ids))
    lines += [f"Reply format: {reply_format}",
              "AGENT ANSWER (written by MARS from the API responses above; use its figures, "
              "addresses, hashes and units exactly; if it includes JSON the user asked for, reproduce that "
              "JSON unchanged):",
              (result.get("reply") or "").strip()[:12000]]
    return "\n".join(lines)
