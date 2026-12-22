"""External Ticket Analysis Agent connection (spec 027).

A workspace can hand its Zendesk ticket summaries and suggested solutions to the separate Ticket
Analysis Agent (the zendesk-kb-agent service). The agent reads the whole thread once, then writes
both the summary and the KB-backed suggested solution from that one reading.

The agent's address is set by the server operator (``TICKET_AGENT_URL``, usually
``http://127.0.0.1:8001``) together with its access key (``TICKET_AGENT_ACCESS_KEY``). Workspaces
only choose between the built-in analysis and the agent (``zendesk_ticket_engine`` in bot config);
they can't enter a URL.

One agent run answers both the summary and the draft for the same ticket state, so results are
cached briefly per ticket, thread state and settings, and concurrent requests share one run.
"""
from __future__ import annotations

import asyncio
import hashlib
import json
import os
import time
from typing import Any, Awaitable, Callable, Dict, List, Optional

import httpx

import third_party_policy

ENGINE_FIELD = "zendesk_ticket_engine"
ENGINE_BUILTIN = "builtin"
ENGINE_EXTERNAL = "external"
ENGINES = (ENGINE_BUILTIN, ENGINE_EXTERNAL)
DEFAULT_NAME = "Ticket Analysis Agent"
# A long thread is read in several sequential model calls, plus a possible draft retry.
ANALYZE_TIMEOUT = 600.0
HEALTH_TIMEOUT = 10.0
CACHE_TTL_SECONDS = 1800
CACHE_MAX_ENTRIES = 500
NEEDS_REVIEW = "Needs agent review"
DRAFT_GROUPS = ("knowledge", "ticket_solutions", "urls", "documents")


class TicketAgentError(Exception):
    """A problem reaching or using the agent, with a message fit for the support agent."""


def agent_url() -> str:
    """The operator-configured agent address, without a trailing slash, or '' when not set."""
    return (os.environ.get("TICKET_AGENT_URL") or "").strip().rstrip("/")


def available() -> bool:
    return bool(agent_url())


def _headers() -> Dict[str, str]:
    key = (os.environ.get("TICKET_AGENT_ACCESS_KEY") or "").strip()
    return {"X-Access-Key": key} if key else {}


def uses_agent(config: Optional[Dict[str, Any]] = None) -> bool:
    """Whether Zendesk summaries and drafts go to the agent: always, when this server has one
    (spec 032; the old per-workspace Built-in / External choice is no longer used). BridgeBot's
    built-in analysis runs only on servers without TICKET_AGENT_URL."""
    return available()


SPAM_STATES_SENT = ("suspected", "spam")


def zendesk_setting(config: Optional[Dict[str, Any]], field: str) -> str:
    """Zendesk's own persona or custom instructions ("persona" | "custom_instructions"), saved on
    Zendesk Settings as zendesk_<field>. Until it has been saved there, the chat bot's value
    (Discord Settings) applies, so existing workspaces keep their behaviour."""
    config = config or {}
    value = config.get(f"zendesk_{field}")
    return str((config.get(field) if value is None else value) or "")


def with_third_party_rule(instructions: str) -> str:
    """The Zendesk custom instructions with the built-in approved-third-parties rule ahead of them
    (spec 048/050), so the Ticket Analysis Agent applies it too. The do-not-mention list is in the instructions."""
    rule = third_party_policy.rule("workspace rules that follow")
    instructions = (instructions or "").strip()
    return f"{rule}\n\nWorkspace rules:\n{instructions}" if instructions else rule


def _comment(comment: Dict[str, Any]) -> Dict[str, Any]:
    out = {k: comment.get(k) for k in ("id", "author_id", "created_at", "public", "body")}
    out["attachments"] = list(comment.get("attachments") or [])
    if comment.get("role"):
        out["role"] = comment["role"]  # Zendesk user role: end-user, agent or admin
    return out


def build_payload(instance_id: str, ticket: Dict[str, Any], history: List[Dict[str, Any]],
                  config: Dict[str, Any], linked_source_ids: List[str], api_key: str,
                  model: Optional[str], spam: Optional[Dict[str, Any]] = None,
                  own_source_ids: Optional[List[str]] = None) -> Dict[str, Any]:
    """The agent's /api/analyze request for one Zendesk ticket. spam is the ticket's spam review
    (spec 010), sent only when it's suspected or confirmed spam, so the agent can flag it in the summary."""
    payload = {
        "instance_id": instance_id,
        "ticket": {
            "id": ticket.get("id"), "subject": ticket.get("subject") or "",
            "status": ticket.get("status") or "", "requester_id": ticket.get("requester_id"),
            "description": ticket.get("description") or "",
            "comments": [_comment(c) for c in history],
        },
        "persona": zendesk_setting(config, "persona"),
        "bot_name": config.get("name") or "",
        "custom_instructions": with_third_party_rule(zendesk_setting(config, "custom_instructions")),
        "summary_instructions": config.get("zendesk_summary_instructions") or "",
        "linked_source_ids": list(linked_source_ids),
    }
    # The ticket's own saved Knowledge Base entry (entries no longer name their ticket), so the agent
    # doesn't use it as evidence for this same ticket.
    if own_source_ids:
        payload["own_source_ids"] = list(own_source_ids)
    if (spam or {}).get("state") in SPAM_STATES_SENT:
        payload["spam"] = {"state": spam["state"], "reason": str(spam.get("reason") or "")[:2000]}
    if model:
        payload["model"] = model
    if api_key:
        payload["api_key"] = api_key
    return payload


def cache_key(payload: Dict[str, Any], kb_revision: int = 0) -> str:
    """Same ticket thread, settings, linked entries, key and Knowledge Base revision (spec 056)
    → same analysis. The revision is cache material only; it isn't sent to the agent."""
    material = {k: v for k, v in payload.items() if k != "api_key"}
    material["kb_revision"] = kb_revision
    material["api_key_hash"] = hashlib.sha256((payload.get("api_key") or "").encode()).hexdigest()
    return hashlib.sha256(json.dumps(material, sort_keys=True, default=str).encode()).hexdigest()


class AnalysisCache:
    """Short-lived results per cache key; callers asking for the same key share one run."""

    def __init__(self, ttl: float = CACHE_TTL_SECONDS, max_entries: int = CACHE_MAX_ENTRIES):
        self.ttl, self.max_entries = ttl, max_entries
        self._results: Dict[str, tuple[float, Dict[str, Any]]] = {}
        self._running: Dict[str, asyncio.Future] = {}

    def _prune(self, now: float) -> None:
        for key in [k for k, (expires, _) in self._results.items() if expires <= now]:
            del self._results[key]
        while len(self._results) > self.max_entries:
            del self._results[min(self._results, key=lambda k: self._results[k][0])]

    async def get_or_run(self, key: str, run: Callable[[], Awaitable[Dict[str, Any]]],
                         fresh: bool = False) -> tuple[Dict[str, Any], bool]:
        """Returns (result, fresh): fresh is False when served from cache or a shared run.
        With fresh=True (spec 056) the cached result is ignored and the agent runs again; the new
        result replaces it. A run already in progress is waited for first, never duplicated: if
        another fresh request started it, its result is shared."""
        now = time.monotonic()
        self._prune(now)
        while key in self._running:
            running = self._running[key]
            if not fresh or getattr(running, "fresh", False):
                return await asyncio.shield(running), False
            try:  # a fresh request behind a normal run: let it finish, then run again
                await asyncio.shield(running)
            except Exception:
                pass
        if not fresh and key in self._results:
            return self._results[key][1], False
        future = asyncio.get_running_loop().create_future()
        future.fresh = fresh
        self._running[key] = future
        try:
            result = await run()
        except BaseException as e:
            if not future.done():
                future.set_exception(e)
                future.exception()  # mark retrieved: waiters re-raise it, nobody else needs to
            raise
        else:
            self._results[key] = (time.monotonic() + self.ttl, result)
            future.set_result(result)
            return result, True
        finally:
            self._running.pop(key, None)


def _detail(response: httpx.Response) -> str:
    try:
        detail = response.json().get("detail")
    except Exception:
        detail = None
    return detail if isinstance(detail, str) and detail else (response.text or "")[:300]


async def analyze(payload: Dict[str, Any], client: Optional[httpx.AsyncClient] = None) -> Dict[str, Any]:
    url = agent_url()
    if not url:
        raise TicketAgentError(f"{DEFAULT_NAME} isn't configured on this server (TICKET_AGENT_URL).")
    owns = client is None
    client = client or httpx.AsyncClient(timeout=ANALYZE_TIMEOUT)
    try:
        response = await client.post(f"{url}/api/analyze", json=payload, headers=_headers())
    except httpx.TimeoutException as e:
        raise TicketAgentError(f"{DEFAULT_NAME} didn't answer within {int(ANALYZE_TIMEOUT)} seconds.") from e
    except httpx.HTTPError as e:
        raise TicketAgentError(f"{DEFAULT_NAME} isn't reachable: {type(e).__name__}.") from e
    finally:
        if owns:
            await client.aclose()
    if response.status_code in (401, 429):
        raise TicketAgentError(f"{DEFAULT_NAME} rejected BridgeBot's access key. Check that "
                               "TICKET_AGENT_ACCESS_KEY is the same on both servers.")
    if response.status_code >= 400:
        raise TicketAgentError(f"{DEFAULT_NAME} error {response.status_code}: {_detail(response)}")
    try:
        result = response.json()
    except ValueError as e:
        raise TicketAgentError(f"{DEFAULT_NAME} returned an unreadable answer.") from e
    if not isinstance(result, dict) or "summary" not in result or "solution" not in result:
        raise TicketAgentError(f"{DEFAULT_NAME} returned an unexpected answer.")
    return result


async def health() -> Dict[str, Any]:
    url = agent_url()
    if not url:
        return {"ok": False, "error": "not configured"}
    try:
        async with httpx.AsyncClient(timeout=HEALTH_TIMEOUT) as client:
            response = await client.get(f"{url}/api/health", headers=_headers())
        if response.status_code != 200:
            return {"ok": False, "error": f"HTTP {response.status_code}"}
        data = response.json()
        db = data.get("database") or {}
        embedder = data.get("embedder") or {}
        gridscan = data.get("gridscan_agent") or {}
        return {"ok": bool(data.get("ok")), "warnings": data.get("warnings") or [],
                "database_connected": bool(db.get("connected")), "database_error": db.get("error"),
                "bm25_mode": data.get("bm25_mode"), "vector_search": data.get("vector_search"),
                "embedder": embedder.get("status") if isinstance(embedder.get("status"), str) else embedder.get("model"),
                "default_model": data.get("default_model"),
                "own_key_configured": bool(data.get("anthropic_key_configured")),
                "gridscan": gridscan if isinstance(gridscan, dict) else {"status": gridscan}}
    except Exception as e:
        return {"ok": False, "error": type(e).__name__}


def draft_text(result: Dict[str, Any]) -> str:
    solution = result.get("solution") or {}
    return (solution.get("draft") or "").strip() or NEEDS_REVIEW


def evidence_view(result: Dict[str, Any]) -> Dict[str, Any]:
    """The agent's sources in the shape the Zendesk page already shows for built-in drafts."""
    sources = result.get("sources") or {}
    return {**{group: list(sources.get(group) or []) for group in DRAFT_GROUPS},
            "linked_not_sent": list(sources.get("linked_not_sent") or [])}


def usage(result: Dict[str, Any]) -> tuple[int, int]:
    u = ((result.get("debug") or {}).get("usage") or {})
    return int(u.get("input_tokens") or 0), int(u.get("output_tokens") or 0)
