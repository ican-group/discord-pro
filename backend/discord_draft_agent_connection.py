"""Discord Draft Agent connection for BridgeBot (drop into discord-pro/backend/).

BridgeBot is the controller: its ``on_message`` decides which Discord messages are questions worth
drafting, sends the conversation around each one to the separate draft agent (the kb-discord-agent
service), and posts what comes back to a private staff review channel. The agent never connects to
Discord itself: it reads the conversation, checks it against BridgeBot's ParadeDB knowledge base
(read-only) and live chain data, and returns a reviewed draft, "Needs agent review", or a skip.

Mirrors ticket_agent_connection.py. Server operator env:
  DISCORD_DRAFT_AGENT_URL         e.g. http://127.0.0.1:8002
  DISCORD_DRAFT_AGENT_ACCESS_KEY  must equal the agent's DRAFT_AGENT_ACCESS_KEY
Per-workspace settings live in discord_config (see CONFIG_FIELDS).
"""
from __future__ import annotations

import asyncio
import logging
import os
from typing import Any, Awaitable, Callable, Dict, Iterable, List, Optional, Set

import httpx

logger = logging.getLogger(__name__)

DEFAULT_NAME = "Discord Draft Agent"
# Two Claude calls plus parallel live lookups; the agent's own timeouts are lower than this.
DRAFT_TIMEOUT = float(os.environ.get("DISCORD_DRAFT_AGENT_TIMEOUT", "600"))
HEALTH_TIMEOUT = 10.0
HISTORY_LIMIT = 40
NEEDS_REVIEW = "Needs agent review"
DISCORD_LIMIT = 2000

# discord_config fields BridgeBot reads (all optional; the agent is off unless enabled is true).
ENABLED_FIELD = "draft_agent_enabled"                # bool
REVIEW_CHANNEL_FIELD = "draft_agent_review_channel_id"  # staff-only channel for drafts
CHANNELS_FIELD = "draft_agent_channel_ids"           # channels to watch; empty = monitored_channel_ids
MODEL_FIELD = "draft_agent_model"                    # optional model override
CONFIG_FIELDS = (ENABLED_FIELD, REVIEW_CHANNEL_FIELD, CHANNELS_FIELD, MODEL_FIELD)


class DraftAgentError(Exception):
    """A problem reaching or using the agent, with a message fit for staff."""


def agent_url() -> str:
    return (os.environ.get("DISCORD_DRAFT_AGENT_URL") or "").strip().rstrip("/")


def available() -> bool:
    return bool(agent_url())


def _headers() -> Dict[str, str]:
    key = (os.environ.get("DISCORD_DRAFT_AGENT_ACCESS_KEY") or "").strip()
    return {"X-Access-Key": key} if key else {}


# ---------- which messages to draft ----------

def _norm_role(name: str) -> str:
    """BridgeBot's staff-role normalisation: lowercase, no spaces, '-' or '_'."""
    return "".join((name or "").strip().lower().split()).replace("-", "").replace("_", "")


def has_staff_role(member, staff_role_name: str) -> bool:
    """Same match BridgeBot's on_message uses for human takeover."""
    want = _norm_role(staff_role_name)
    if not want:
        return False
    return any(_norm_role(getattr(r, "name", "")) == want for r in (getattr(member, "roles", None) or []))


def watched_channels(config: Dict[str, Any]) -> Set[str]:
    ids = config.get(CHANNELS_FIELD) or config.get("monitored_channel_ids") or []
    return {str(i) for i in ids}


def _channel_ids(message) -> Set[str]:
    """The channel and, for a thread, its parent: watching a channel also watches its threads."""
    ch = message.channel
    return {str(x) for x in (getattr(ch, "id", None), getattr(ch, "parent_id", None)) if x}


def should_draft(message, config: Dict[str, Any], is_staff: bool) -> bool:
    """A non-staff, non-bot guild message in a watched channel, with a review channel to post to."""
    if not available() or not config.get(ENABLED_FIELD) or not config.get(REVIEW_CHANNEL_FIELD):
        return False
    if message.author.bot or is_staff or message.guild is None or not (message.content or "").strip():
        return False
    watched = watched_channels(config)
    return not watched or bool(watched & _channel_ids(message))


# ---------- payload ----------

def message_payload(message, staff_role_name: str = "", staff_ids: Optional[Iterable[str]] = None) -> Dict[str, Any]:
    """One discord.py Message in the agent's shape.

    staff_ids, when given, are author IDs BridgeBot already knows are staff (its REST role check);
    otherwise the author's cached roles are matched against staff_role_name.
    """
    ref = getattr(message, "reference", None)
    channel = message.channel
    author_id = str(message.author.id)
    is_staff = author_id in set(staff_ids) if staff_ids is not None else has_staff_role(message.author, staff_role_name)
    return {
        "id": str(message.id),
        "author": {"id": author_id, "name": getattr(message.author, "display_name", None) or message.author.name,
                   "bot": bool(message.author.bot), "is_staff": bool(is_staff)},
        "content": message.content or "",
        "created_at": message.created_at.isoformat(),
        "reference_id": str(ref.message_id) if ref and getattr(ref, "message_id", None) else None,
        "thread_id": str(channel.id) if getattr(channel, "parent_id", None) else None,
    }


async def build_payload(instance_id: str, trigger, staff_role_name: str = "", limit: int = HISTORY_LIMIT,
                        staff_ids: Optional[Iterable[str]] = None, model: Optional[str] = None) -> Dict[str, Any]:
    """The trigger plus recent history from the same channel or thread."""
    history: List = [m async for m in trigger.channel.history(limit=limit, before=trigger)]
    staff = set(staff_ids) if staff_ids is not None else None
    messages = [message_payload(m, staff_role_name, staff) for m in reversed(history)]
    messages.append(message_payload(trigger, staff_role_name, staff))
    payload = {"instance_id": instance_id, "guild_id": str(trigger.guild.id) if trigger.guild else None,
               "channel_id": str(trigger.channel.id), "channel_name": getattr(trigger.channel, "name", ""),
               "trigger_message_id": str(trigger.id), "messages": messages}
    if model:
        payload["model"] = model
    return payload


# ---------- calling the agent ----------

def _detail(response: httpx.Response) -> str:
    try:
        detail = response.json().get("detail")
    except Exception:
        detail = None
    return detail if isinstance(detail, str) and detail else (response.text or "")[:300]


async def draft(payload: Dict[str, Any], model: Optional[str] = None,
                client: Optional[httpx.AsyncClient] = None) -> Dict[str, Any]:
    url = agent_url()
    if not url:
        raise DraftAgentError(f"{DEFAULT_NAME} isn't configured on this server (DISCORD_DRAFT_AGENT_URL).")
    body = {**payload, **({"model": model} if model else {})}
    owns = client is None
    client = client or httpx.AsyncClient(timeout=DRAFT_TIMEOUT)
    try:
        r = await client.post(f"{url}/api/draft", json=body, headers=_headers())
    except httpx.TimeoutException as e:
        raise DraftAgentError(f"{DEFAULT_NAME} didn't answer within {int(DRAFT_TIMEOUT)} seconds.") from e
    except httpx.HTTPError as e:
        raise DraftAgentError(f"{DEFAULT_NAME} isn't reachable: {type(e).__name__}.") from e
    finally:
        if owns:
            await client.aclose()
    if r.status_code == 401:
        raise DraftAgentError(f"{DEFAULT_NAME} rejected BridgeBot's access key. Check that "
                              "DISCORD_DRAFT_AGENT_ACCESS_KEY matches the agent's DRAFT_AGENT_ACCESS_KEY.")
    if r.status_code >= 400:
        raise DraftAgentError(f"{DEFAULT_NAME} error {r.status_code}: {_detail(r)}")
    try:
        result = r.json()
    except ValueError as e:
        raise DraftAgentError(f"{DEFAULT_NAME} returned an unreadable answer.") from e
    if not isinstance(result, dict) or "status" not in result or "draft" not in result:
        raise DraftAgentError(f"{DEFAULT_NAME} returned an unexpected answer.")
    return result


async def health() -> Dict[str, Any]:
    url = agent_url()
    if not url:
        return {"ok": False, "error": "not configured"}
    try:
        async with httpx.AsyncClient(timeout=HEALTH_TIMEOUT) as client:
            r = await client.get(f"{url}/api/health", headers=_headers())
        if r.status_code != 200:
            return {"ok": False, "error": f"HTTP {r.status_code}"}
        data = r.json()
        return {"ok": bool(data.get("ok")), "warnings": data.get("warnings") or [],
                "kb": (data.get("kb") or {}).get("mode"), "gridscan": (data.get("gridscan") or {}).get("mode")}
    except Exception as e:
        return {"ok": False, "error": type(e).__name__}


# ---------- what staff see ----------

def review_view(result: Dict[str, Any]) -> Dict[str, Any]:
    """What a reviewer needs: status, trigger, summary, reply and the two kinds of sources."""
    d = result.get("draft") or {}
    return {
        "status": result.get("status"),
        "trigger": (result.get("trigger") or {}).get("content", ""),
        "trigger_id": (result.get("trigger") or {}).get("id"),
        "channel_id": (result.get("channel") or {}).get("id"),
        "summary": (result.get("analysis") or {}).get("summary", ""),
        "reply": d.get("reply") or NEEDS_REVIEW,
        "reason": d.get("reason", ""),
        "kb_sources": [{"ref": k["ref"], "title": k["title"], "url": k.get("url")} for k in (result.get("kb") or {}).get("results", [])],
        "live_sources": [{"ref": l["ref"], "intent": l["intent"], "value": l["value"], "reply": l["reply"]}
                         for l in (result.get("live") or {}).get("lookups", []) if l.get("ok")],
        "claims": d.get("claims", []),
        "run_id": result.get("run_id"),
    }


def usage(result: Dict[str, Any]) -> tuple[int, int]:
    u = result.get("usage") or {}
    return int(u.get("input_tokens") or 0), int(u.get("output_tokens") or 0)


def format_review(view: Dict[str, Any], guild_id: Optional[str] = None) -> List[str]:
    """Staff-channel messages (each within Discord's 2000-character limit)."""
    label = {"draft": "Draft ready for review", "needs_review": NEEDS_REVIEW}.get(view.get("status"), str(view.get("status")))
    link = (f"https://discord.com/channels/{guild_id}/{view['channel_id']}/{view['trigger_id']}"
            if guild_id and view.get("channel_id") and view.get("trigger_id") else "")
    head = [f"**{label}**" + (f" · {link}" if link else ""),
            f"> {(view.get('trigger') or '')[:300]}"]
    if view.get("summary"):
        head.append(f"**Summary:** {view['summary'][:500]}")
    sources = [f"KB {s['ref']}: {s['title']}" for s in view.get("kb_sources") or []]
    sources += [f"Live {s['ref']}: {s['intent']} {s['value'][:16]}…" for s in view.get("live_sources") or []]
    tail = []
    if sources:
        tail.append("**Sources:** " + "; ".join(sources)[:600])
    if view.get("reason"):
        tail.append(f"_{view['reason'][:300]}_")
    reply = view.get("reply") or NEEDS_REVIEW
    out = ["\n".join(head)]
    out += [reply[i:i + DISCORD_LIMIT - 10] for i in range(0, len(reply), DISCORD_LIMIT - 10)]
    if tail:
        out.append("\n".join(tail))
    return [m[:DISCORD_LIMIT] for m in out if m.strip()]


# ---------- background dispatch ----------

class DraftDispatcher:
    """Runs drafts in the background so BridgeBot's own reply path never waits on the agent.

    One run per trigger message at a time; tasks are kept referenced until they finish.
    """

    def __init__(self):
        self._tasks: Set[asyncio.Task] = set()
        self._running: Set[str] = set()

    def submit(self, trigger, instance_id: str, config: Dict[str, Any],
               post_review: Callable[[str, List[str]], Awaitable[None]],
               staff_ids: Optional[Iterable[str]] = None) -> Optional[asyncio.Task]:
        key = f"{instance_id}:{trigger.id}"
        if key in self._running:
            return None
        self._running.add(key)
        task = asyncio.create_task(self._run(key, trigger, instance_id, config, post_review, staff_ids))
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)
        return task

    async def _run(self, key, trigger, instance_id, config, post_review, staff_ids):
        review_channel = str(config.get(REVIEW_CHANNEL_FIELD))
        try:
            payload = await build_payload(instance_id, trigger, config.get("staff_role_name") or "",
                                          staff_ids=staff_ids, model=config.get(MODEL_FIELD) or None)
            result = await draft(payload)
            if result.get("status") == "skipped":
                logger.info("[draft-agent] skipped trigger=%s: %s", trigger.id, (result.get("draft") or {}).get("reason", ""))
                return
            guild_id = str(trigger.guild.id) if trigger.guild else None
            await post_review(review_channel, format_review(review_view(result), guild_id))
        except DraftAgentError as e:
            logger.warning("[draft-agent] trigger=%s: %s", trigger.id, e)
        except Exception:
            logger.exception("[draft-agent] trigger=%s failed", trigger.id)
        finally:
            self._running.discard(key)
