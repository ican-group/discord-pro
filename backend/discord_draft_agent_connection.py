"""Discord Draft Agent connection for BridgeBot (drop into discord-pro/backend/).

BridgeBot is the controller: its ``on_message`` decides which Discord messages are questions worth
drafting and sends the conversation around each one to the separate draft agent (the kb-discord-agent
service). The agent never connects to Discord itself: it reads the conversation, checks it against
BridgeBot's ParadeDB knowledge base (read-only) and live chain data, and returns a reviewed draft,
"Needs agent review", or a skip. Drafts are stored in BridgeBot (DraftStore, Mongo collection
``discord_drafts``) and reviewed on BridgeBot's Discord Drafts page, like Zendesk tickets: staff edit
the reply and post it to Discord as BridgeBot, or dismiss it.

Mirrors ticket_agent_connection.py. Server operator env:
  DISCORD_DRAFT_AGENT_URL         e.g. http://127.0.0.1:8002
  DISCORD_DRAFT_AGENT_ACCESS_KEY  must equal the agent's DRAFT_AGENT_ACCESS_KEY
Per-workspace settings live in discord_config (see CONFIG_FIELDS).
"""
from __future__ import annotations

import asyncio
import logging
import os
import re
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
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
# Wait this long after a member's last message before drafting, so a burst of messages gives one draft.
DEBOUNCE_SECONDS = float(os.environ.get("DISCORD_DRAFT_DEBOUNCE_SECONDS", "20"))

# discord_config fields BridgeBot reads (all optional; the agent is off unless enabled is true).
ENABLED_FIELD = "draft_agent_enabled"                # bool
CHANNELS_FIELD = "draft_agent_channel_ids"           # channels to watch; empty = monitored_channel_ids
MODEL_FIELD = "draft_agent_model"                    # optional model override
HOLD_FIELD = "draft_agent_hold_replies"             # bool: the bot doesn't auto-reply to drafted messages
CONFIG_FIELDS = (ENABLED_FIELD, CHANNELS_FIELD, MODEL_FIELD, HOLD_FIELD)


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


def hold_replies(config: Dict[str, Any]) -> bool:
    """True when a message sent for drafting should get no automatic bot reply: staff review first."""
    return bool(config.get(ENABLED_FIELD) and config.get(HOLD_FIELD))


# ---------- reactions while a reply is held for review ----------

REACT_GREETING = "\N{WAVING HAND SIGN}"   # 👋 a greeting or "anyone here?"
REACT_QUESTION = "\N{EYES}"               # 👀 a question sent to the team for review
GREETING_WINDOW = timedelta(minutes=15)    # a greeting within this of the last one is "another greeting"
NUDGE_EVERY = timedelta(minutes=5)         # at most one greeting reply per member and channel in this time

_GREETING_WORD = re.compile(r"^(h+i+|h+e+y+a*|h+e+l+o+|h+e+e*l+o*|hiya|y+o+|gm|gn|sup|howdy|hallo|hola|ola|greetings|"
                            r"morning|afternoon|evening|good|day)$")
_PING_WHO = {"anyone", "anybody", "someone", "somebody", "you", "u", "ya", "team", "support", "mods", "admins", "staff"}
_PING_WHERE = {"here", "there", "around", "online", "available", "awake", "alive"}
_FILLER = _PING_WHO | _PING_WHERE | {"is", "are", "r", "still", "all", "everyone", "everybody", "guys", "folks", "people",
                                     "friends", "bot", "there", "again", "please", "pls", "ok", "okay", "ping", "the", "and",
                                     "o", "oh", "hey", "yall", "y'all"}


def is_greeting(text: str) -> bool:
    """A greeting or presence check with nothing else in it: "hi", "hello?", "anyone here", "are you there".
    Anything with more words than that (a question, a problem) is left to the agent."""
    raw = (text or "").lower()
    words = re.findall(r"[a-z']+", raw)
    if not words:
        return "\N{WAVING HAND SIGN}" in raw
    if len(words) > 8:
        return False
    greeting = any(_GREETING_WORD.match(w) for w in words)
    ping = any(w in _PING_WHO for w in words) and any(w in _PING_WHERE for w in words)
    return (greeting or ping) and all(_GREETING_WORD.match(w) or w in _FILLER for w in words)


def greeting_response(now: datetime, last_greeting: Optional[datetime], last_reply: Optional[datetime],
                      question_pending: bool) -> str:
    """"wave" (react 👋) or "reply" (greet back and ask how to help). Another greeting soon after the
    last one gets a reply, at most one every few minutes. While their question waits for review,
    greetings only get 👋: the 👀 on the question already shows it was seen."""
    if question_pending or last_greeting is None or now - last_greeting >= GREETING_WINDOW:
        return "wave"
    if last_reply is not None and now - last_reply < NUDGE_EVERY:
        return "wave"
    return "reply"


def greeting_reply(name: str) -> str:
    """The fixed reply to another greeting (no AI text, so it needs no review)."""
    return f"Hi {name}! \N{WAVING HAND SIGN} How can I help?"


def answer_after_skip(result: Dict[str, Any], config: Dict[str, Any]) -> bool:
    """A held message the agent found nothing to draft for (a greeting, "are you there?"): let the bot
    give its normal reply, so the member isn't left waiting. Not when staff already answered."""
    return (hold_replies(config) and result.get("status") == "skipped"
            and not (result.get("analysis") or {}).get("staff_answered"))


def should_draft(message, config: Dict[str, Any], is_staff: bool) -> bool:
    """A non-staff, non-bot guild message in a watched channel (all channels when none are listed)."""
    if not available() or not config.get(ENABLED_FIELD):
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
                        staff_ids: Optional[Iterable[str]] = None, model: Optional[str] = None,
                        api_key: Optional[str] = None) -> Dict[str, Any]:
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
    if api_key:  # the workspace's Discord key (Discord Settings); else the agent uses its own
        payload["api_key"] = api_key
    return payload


def discord_api_key(config: Optional[Dict[str, Any]]) -> str:
    return ((config or {}).get("discord_api_key") or "").strip()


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
                "kb": (data.get("kb") or {}).get("mode"), "gridscan": (data.get("gridscan") or {}).get("mode"),
                "own_key_configured": bool(data.get("llm_key_configured")),
                "default_model": data.get("default_model")}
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


# ---------- review store (BridgeBot's Mongo) ----------

DRAFTS_COLLECTION = "discord_drafts"
STATE_PENDING, STATE_POSTING, STATE_POSTED, STATE_DISMISSED = "pending", "posting", "posted", "dismissed"
LIST_STATES = (STATE_PENDING, STATE_POSTED, STATE_DISMISSED)
SUPERSEDED = "Replaced by a newer draft for the same conversation."
_KB_EXCERPT = 600


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def draft_key(instance_id: str, trigger_id: str) -> str:
    return f"{instance_id}:{trigger_id}"


def _result_fields(result: Dict[str, Any]) -> Dict[str, Any]:
    """What staff review needs from one agent result (the agent keeps the full run by run_id)."""
    d = result.get("draft") or {}
    a = result.get("analysis") or {}
    conv = result.get("conversation") or {}
    trig = result.get("trigger") or {}
    return {
        "agent_status": result.get("status"),
        "trigger": {k: trig.get(k) for k in ("id", "author_id", "author_name", "content", "created_at")},
        "conversation": [{k: m.get(k) for k in ("id", "ref", "author_name", "role", "content", "created_at", "is_trigger")}
                         for m in conv.get("included") or []],
        "excluded_count": len(conv.get("excluded") or []),
        "summary": a.get("summary") or "",
        "unresolved_question": a.get("unresolved_question") or "",
        "draft_reply": (d.get("reply") or "") if result.get("status") == "draft" else "",
        "reason": d.get("reason") or "",
        "claims": d.get("claims") or [],
        "kb_sources": [{"ref": k.get("ref"), "title": k.get("title"), "kind": k.get("kind"), "url": k.get("url") or "",
                        "excerpt": (k.get("content") or "")[:_KB_EXCERPT]} for k in (result.get("kb") or {}).get("results") or []],
        "live_sources": [{"ref": l.get("ref"), "kind": l.get("kind"), "intent": l.get("intent"), "value": l.get("value"),
                          "reply": l.get("reply") or ""} for l in (result.get("live") or {}).get("lookups") or [] if l.get("ok")],
        "identifiers": [{k: i.get(k) for k in ("type", "value", "valid", "detail")} for i in result.get("identifiers") or []],
        "model": result.get("model"), "usage": result.get("usage") or {}, "agent_run_id": result.get("run_id"),
    }


def list_view(doc: Dict[str, Any]) -> Dict[str, Any]:
    trig = doc.get("trigger") or {}
    return {"id": doc["_id"], "state": doc.get("state"), "agent_status": doc.get("agent_status"),
            "channel_name": doc.get("channel_name") or "", "author_name": trig.get("author_name") or "",
            "trigger_preview": (trig.get("content") or "")[:160], "created_at": doc.get("created_at"),
            "staff_replied_at": doc.get("staff_replied_at"), "dismiss_reason": doc.get("dismiss_reason") or ""}


def _role(entry: Dict[str, Any]) -> str:
    author = entry["author"]
    return "bot" if author["bot"] else "staff" if author["is_staff"] else "user"


async def newer_messages(channel, after_id: str, staff_role_name: str = "", limit: int = 25) -> List[Dict[str, Any]]:
    """Messages posted in the channel (or thread) after after_id, oldest first: how the conversation
    has moved on since a draft was made."""
    out = []
    async for m in channel.history(limit=limit, after=SimpleNamespace(id=int(after_id)), oldest_first=True):
        entry = message_payload(m, staff_role_name)
        out.append({"id": entry["id"], "author_id": entry["author"]["id"], "author_name": entry["author"]["name"],
                    "role": _role(entry), "content": entry["content"], "created_at": entry["created_at"],
                    "jump_url": getattr(m, "jump_url", "") or ""})
    return out


def detail_view(doc: Dict[str, Any]) -> Dict[str, Any]:
    return {**{k: v for k, v in doc.items() if k != "_id"}, "id": doc["_id"]}


class DraftStore:
    """Drafts awaiting staff review, one per trigger message, in BridgeBot's Mongo."""

    def __init__(self, collection):
        self.c = collection
        self._indexed = False

    async def _ensure_indexes(self):
        if not self._indexed:
            await self.c.create_index([("instance_id", 1), ("state", 1), ("created_at", -1)])
            await self.c.create_index([("instance_id", 1), ("channel_id", 1), ("state", 1)])
            self._indexed = True

    async def save(self, instance_id: str, result: Dict[str, Any], guild_id: Optional[str] = None,
                   jump_url: str = "") -> Optional[Dict[str, Any]]:
        """Store a draft or Needs agent review (skips aren't stored). Older pending drafts from the
        same member in the same channel are dismissed as superseded."""
        if result.get("status") not in ("draft", "needs_review"):
            return None
        await self._ensure_indexes()
        fields = _result_fields(result)
        channel = result.get("channel") or {}
        trig_id = str(fields["trigger"]["id"])
        key = draft_key(instance_id, trig_id)
        now = _now()
        await self.c.update_many(
            {"instance_id": instance_id, "channel_id": channel.get("id"), "state": STATE_PENDING,
             "trigger.author_id": fields["trigger"]["author_id"], "_id": {"$ne": key}},
            {"$set": {"state": STATE_DISMISSED, "dismissed_by": "BridgeBot", "dismissed_at": now,
                      "dismiss_reason": SUPERSEDED, "updated_at": now}})
        doc = {**fields, "instance_id": instance_id, "guild_id": guild_id or channel.get("guild_id"),
               "channel_id": channel.get("id"), "channel_name": channel.get("name") or "", "jump_url": jump_url,
               "updated_at": now}
        await self.c.update_one({"_id": key}, {"$set": doc, "$setOnInsert": {"state": STATE_PENDING, "created_at": now}},
                                upsert=True)
        return await self.c.find_one({"_id": key})

    async def replace_result(self, instance_id: str, key: str, result: Dict[str, Any], retarget: bool = False,
                             jump_url: Optional[str] = None) -> Optional[Dict[str, Any]]:
        """Regenerate: new agent output on a pending draft (a skip keeps the old draft, with the reason).

        retarget: staff picked another message to answer, so the draft always moves to it, even when the
        agent finds nothing to draft (then the reply is left for staff to write)."""
        if retarget:
            fields = _result_fields(result)
            note = ""
            if result.get("status") not in ("draft", "needs_review"):
                reason = (result.get("draft") or {}).get("reason") or "Nothing useful to add."
                note = f"The agent found nothing to draft for this message: {reason} Write a reply yourself, or dismiss."
            extra = {"jump_url": jump_url} if jump_url is not None else {}
            await self.c.update_one({"_id": key, "instance_id": instance_id, "state": STATE_PENDING},
                                    {"$set": {**fields, **extra, "regenerate_note": note, "staff_replied_at": None,
                                              "updated_at": _now()}})
        elif result.get("status") not in ("draft", "needs_review"):
            reason = (result.get("draft") or {}).get("reason") or "The agent found nothing to add."
            await self.c.update_one({"_id": key, "instance_id": instance_id},
                                    {"$set": {"regenerate_note": f"Regenerated: no draft needed. {reason}", "updated_at": _now()}})
        else:
            await self.c.update_one({"_id": key, "instance_id": instance_id, "state": STATE_PENDING},
                                    {"$set": {**_result_fields(result), "regenerate_note": "", "updated_at": _now()}})
        return await self.get(instance_id, key)

    async def has_pending(self, instance_id: str, channel_id: str, author_id: str) -> bool:
        """Does this member have a question waiting for review in this channel?"""
        return await self.c.count_documents({"instance_id": instance_id, "channel_id": str(channel_id),
                                             "trigger.author_id": str(author_id),
                                             "state": {"$in": [STATE_PENDING, STATE_POSTING]}}, limit=1) > 0

    async def note_staff_reply(self, instance_id: str, channel_id: str) -> None:
        """Staff spoke in the channel: flag its pending drafts (they may already be answered)."""
        await self.c.update_many({"instance_id": instance_id, "channel_id": str(channel_id), "state": STATE_PENDING},
                                 {"$set": {"staff_replied_at": _now()}})

    async def list(self, instance_id: str, state: str = STATE_PENDING, limit: int = 50) -> List[Dict[str, Any]]:
        await self._ensure_indexes()
        states = [STATE_PENDING, STATE_POSTING] if state == STATE_PENDING else [state]
        cursor = self.c.find({"instance_id": instance_id, "state": {"$in": states}}).sort("created_at", -1).limit(limit)
        return [list_view(d) async for d in cursor]

    async def counts(self, instance_id: str) -> Dict[str, int]:
        return {s: await self.c.count_documents({"instance_id": instance_id, "state": s}) for s in LIST_STATES}

    async def get(self, instance_id: str, key: str) -> Optional[Dict[str, Any]]:
        return await self.c.find_one({"_id": key, "instance_id": instance_id})

    async def claim_for_post(self, instance_id: str, key: str, user: str) -> Optional[Dict[str, Any]]:
        """pending → posting, atomically, so two reviewers can't post the same draft."""
        return await self.c.find_one_and_update(
            {"_id": key, "instance_id": instance_id, "state": STATE_PENDING},
            {"$set": {"state": STATE_POSTING, "posting_by": user, "updated_at": _now()}})

    async def release(self, instance_id: str, key: str) -> None:
        await self.c.update_one({"_id": key, "instance_id": instance_id, "state": STATE_POSTING},
                                {"$set": {"state": STATE_PENDING, "updated_at": _now()}})

    async def mark_posted(self, instance_id: str, key: str, user: str, text: str, message_id: str) -> Optional[Dict[str, Any]]:
        now = _now()
        doc = await self.get(instance_id, key) or {}
        await self.c.update_one({"_id": key, "instance_id": instance_id},
                                {"$set": {"state": STATE_POSTED, "posted_by": user, "posted_at": now, "posted_text": text,
                                          "posted_message_id": message_id,
                                          "edited": text.strip() != (doc.get("draft_reply") or "").strip(),
                                          "updated_at": now}})
        return await self.get(instance_id, key)

    async def dismiss(self, instance_id: str, key: str, user: str, reason: str = "") -> Optional[Dict[str, Any]]:
        now = _now()
        await self.c.update_one({"_id": key, "instance_id": instance_id, "state": STATE_PENDING},
                                {"$set": {"state": STATE_DISMISSED, "dismissed_by": user, "dismissed_at": now,
                                          "dismiss_reason": reason.strip()[:300], "updated_at": now}})
        return await self.get(instance_id, key)

    async def restore(self, instance_id: str, key: str) -> Optional[Dict[str, Any]]:
        await self.c.update_one({"_id": key, "instance_id": instance_id, "state": STATE_DISMISSED},
                                {"$set": {"state": STATE_PENDING, "dismiss_reason": "", "updated_at": _now()}})
        return await self.get(instance_id, key)


# ---------- background dispatch ----------

class DraftDispatcher:
    """Runs drafts in the background so BridgeBot's own reply path never waits on the agent.

    Debounced per member and channel: each new message restarts the wait, so a burst of messages
    gives one draft for the latest one. Tasks are kept referenced until they finish.
    """

    def __init__(self, debounce: float = DEBOUNCE_SECONDS):
        self.debounce = debounce
        self._tasks: Set[asyncio.Task] = set()
        self._waiting: Dict[str, asyncio.Task] = {}

    def submit(self, trigger, instance_id: str, config: Dict[str, Any],
               on_result: Callable[[Dict[str, Any], Any], Awaitable[None]],
               staff_ids: Optional[Iterable[str]] = None,
               on_error: Optional[Callable[[str, Any], Awaitable[None]]] = None) -> asyncio.Task:
        key = f"{instance_id}:{trigger.channel.id}:{trigger.author.id}"
        earlier = self._waiting.get(key)
        if earlier and not earlier.done():
            earlier.cancel()  # still in its wait: the newer message replaces it
        task = asyncio.create_task(self._run(key, trigger, instance_id, config, on_result, staff_ids, on_error))
        self._waiting[key] = task
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)
        return task

    async def _run(self, key, trigger, instance_id, config, on_result, staff_ids, on_error=None):
        try:
            await asyncio.sleep(self.debounce)
        except asyncio.CancelledError:
            return
        if self._waiting.get(key) is asyncio.current_task():
            del self._waiting[key]  # from here on a newer message starts its own run
        try:
            payload = await build_payload(instance_id, trigger, config.get("staff_role_name") or "",
                                          staff_ids=staff_ids, model=config.get(MODEL_FIELD) or None,
                                          api_key=discord_api_key(config) or None)
            result = await draft(payload)
            logger.info("[draft-agent] trigger=%s status=%s", trigger.id, result.get("status"))
        except DraftAgentError as e:
            logger.warning("[draft-agent] trigger=%s: %s", trigger.id, e)
            await self._report(on_error, str(e), trigger)
            return
        except Exception as e:
            logger.exception("[draft-agent] trigger=%s failed", trigger.id)
            await self._report(on_error, f"{type(e).__name__}: {str(e)[:200]}", trigger)
            return
        try:
            await on_result(result, trigger)
        except Exception:
            logger.exception("[draft-agent] trigger=%s: saving the draft failed", trigger.id)

    @staticmethod
    async def _report(on_error, message: str, trigger) -> None:
        if on_error:
            try:
                await on_error(message, trigger)
            except Exception:
                logger.exception("[draft-agent] trigger=%s: recording the failure failed", trigger.id)
