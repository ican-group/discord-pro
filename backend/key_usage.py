"""API key activity: which Anthropic key each Claude call used, what it did, and its estimated cost.

Each llm_usage row records the key it used as a fingerprint (key_id: the first 12 hex characters of
the key's SHA-256, never the key), its last 4 characters and whether it was the workspace's own key
(Bot Settings) or the server-wide key (ANTHROPIC_API_KEY). Rows logged before this was added have no
key fields and show as "key not recorded".

Costs are estimates from token counts and the per-model prices below (Anthropic first-party rates
per million tokens). The Anthropic Console has the actual bill.
"""
from __future__ import annotations

import hashlib
import os
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Iterable, List, Optional

# (input $/1M, output $/1M). Claude Haiku 5.5 is cheaper up to 100K prompt tokens.
MODEL_PRICES: Dict[str, tuple] = {
    "claude-fable-5-2": (8.00, 40.00),
    "claude-opus-5-5": (4.00, 20.00),
    "claude-opus-5": (5.00, 25.00),
    "claude-opus-4-8": (5.00, 25.00),
    "claude-sonnet-5-5": (2.00, 10.00),
    "claude-sonnet-5": (2.00, 10.00),
    "claude-sonnet-4-6": (3.00, 15.00),
    "claude-haiku-5-5": (0.10, 0.50),
    "claude-haiku-4-5": (1.00, 5.00),
}
# Prompt caching: cache reads cost a fraction of the input price (by model; 0.1 elsewhere), and cache
# writes (5-minute lifetime) cost 1.25 times it. MARS caches its tool definitions.
CACHE_READ_FACTOR = {"claude-fable-5-2": 0.025, "claude-opus-5-5": 0.05, "claude-sonnet-5-5": 0.05}
CACHE_WRITE_FACTOR = 1.25
HAIKU_55_LONG_PROMPT = 100_000
HAIKU_55_LONG_PRICES = (0.50, 2.50)

TASK_LABELS = {
    "discord_reply": "Discord reply",
    "web_chat": "Web chat reply",
    "api_chat": "External API reply",
    "zendesk_spam_check": "Zendesk spam check",
    "zendesk_summary": "Zendesk ticket summary",
    "zendesk_draft": "Zendesk suggested reply",
    "zendesk_reply": "Zendesk customer reply",
    "ticket_agent": "ZD agent ticket analysis",
    "discord_draft": "Discord draft reply",
    "gridscan_lookup": "MARS lookup",
}
GRIDSCAN_TASKS = ("gridscan_lookup",)
# API Integrations' own key (bot config): sent to MARS with each lookup (spec 033).
GRIDSCAN_KEY_FIELD = "gridscan_api_key"
GRIDSCAN_LABEL_FIELD = "gridscan_api_key_label"
DISCORD_TASKS = ("discord_reply", "discord_draft")
ZENDESK_TASKS = ("zendesk_spam_check", "zendesk_summary", "zendesk_draft", "zendesk_reply", "ticket_agent")
# Zendesk Settings' own key (bot config): used for all Zendesk work, the ZD agent included.
ZENDESK_KEY_FIELD = "zendesk_api_key"
ZENDESK_LABEL_FIELD = "zendesk_api_key_label"
# Discord Settings' own key: used for Discord replies and drafts (Answer this).
DISCORD_KEY_FIELD = "discord_api_key"
DISCORD_LABEL_FIELD = "discord_api_key_label"
SOURCE_LABELS = {"server": "Server key", "workspace": "Workspace key", "discord": "Discord key",
                 "zendesk": "Zendesk key", "gridscan": "API Integrations key",
                 "agent_own": "Drafts agent's own key (before Draft Mode)", "gridscan_own": "MARS's own key (before spec 065)"}
# Rows logged before tasks were recorded: work it out from the platform and session id.
_PLATFORM_TASKS = {"discord": "discord_reply", "web": "web_chat", "api": "api_chat"}
_SESSION_TASKS = (("ticket-agent-", "ticket_agent"), ("zendesk-spam-", "zendesk_spam_check"),
                  ("zendesk-summary-", "zendesk_summary"), ("zendesk-reply-", "zendesk_reply"),
                  ("zendesk-", "zendesk_draft"))

SERVER_KEY_LABEL_ENV = "ANTHROPIC_API_KEY_LABEL"


def server_api_key() -> str:
    return os.environ.get("ANTHROPIC_API_KEY") or os.environ.get("CLAUDE_API_KEY", "")


def server_key_label() -> str:
    return (os.environ.get(SERVER_KEY_LABEL_ENV) or "").strip() or "Server key"


def key_id(api_key: Optional[str]) -> Optional[str]:
    return hashlib.sha256(api_key.encode("utf-8")).hexdigest()[:12] if api_key else None


def last4(api_key: Optional[str]) -> Optional[str]:
    return api_key[-4:] if api_key and len(api_key) >= 8 else None


def key_fields(instance_api_key: Optional[str], source: Optional[str] = None) -> Dict[str, Optional[str]]:
    """The llm_usage fields for the key a call used: the given key (as source, default "workspace")
    when set, else the server key. source "agent_own": the retired Drafts agent's own key (older rows), unknown here."""
    if source in ("agent_own", "gridscan_own"):
        return {"key_source": source, "key_id": None, "key_last4": None}
    source = (source or "workspace") if instance_api_key else "server"
    key = instance_api_key or server_api_key()
    return {"key_source": source, "key_id": key_id(key), "key_last4": last4(key)}


def discord_key(discord_config: Optional[Dict[str, Any]]) -> str:
    return ((discord_config or {}).get(DISCORD_KEY_FIELD) or "").strip()


def gridscan_key(bot_config: Optional[Dict[str, Any]]) -> str:
    return ((bot_config or {}).get(GRIDSCAN_KEY_FIELD) or "").strip()


def lookup_key(bot_config: Optional[Dict[str, Any]]) -> tuple:
    """(key, source) for a MARS lookup (spec 065): the API Integrations key, else the workspace key, else
    the server key. MARS has no Anthropic key of its own, so ("", None) means the lookup can't be paid
    for: MARS refuses it with a reason."""
    k = gridscan_key(bot_config)
    if k:
        return k, "gridscan"
    w = ((bot_config or {}).get("api_key") or "").strip()
    if w:
        return w, "workspace"
    s = server_api_key()
    return (s, "server") if s else ("", None)


def gridscan_key_in_use(bot_config: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    """The key MARS lookups use now: the API Integrations key, else the workspace key, else the server key."""
    k = gridscan_key(bot_config)
    if k:
        return {"gridscan_key_set": True, "key": key_summary(
            "gridscan", k, (bot_config or {}).get(GRIDSCAN_LABEL_FIELD) or SOURCE_LABELS["gridscan"])}
    return {"gridscan_key_set": False, "key": workspace_key(bot_config)}


def zendesk_key(bot_config: Optional[Dict[str, Any]]) -> str:
    return ((bot_config or {}).get(ZENDESK_KEY_FIELD) or "").strip()


def zendesk_api_key(bot_config: Optional[Dict[str, Any]]) -> tuple:
    """(key, source) for a Zendesk call: the Zendesk key, else the workspace key (source "workspace"),
    else None and the server key applies (key_fields falls back to it)."""
    k = zendesk_key(bot_config)
    if k:
        return k, "zendesk"
    return ((bot_config or {}).get("api_key") or None), None


def zendesk_key_in_use(bot_config: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    k = zendesk_key(bot_config)
    if k:
        return {"zendesk_key_set": True,
                "key": key_summary("zendesk", k, (bot_config or {}).get(ZENDESK_LABEL_FIELD) or "Zendesk key")}
    return {"zendesk_key_set": False, "key": workspace_key(bot_config)}


def discord_keys_in_use(discord_config: Optional[Dict[str, Any]], bot_config: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    """What pays for Discord work: replies and drafts (Answer this, written by the same pipeline since
    spec 035) use the Discord key when set, otherwise the workspace or server key."""
    k = discord_key(discord_config)
    if k:
        own = key_summary("discord", k, (discord_config or {}).get(DISCORD_LABEL_FIELD) or "Discord key")
        return {"discord_key_set": True, "replies": own, "drafts": own}
    used = workspace_key(bot_config)
    return {"discord_key_set": False, "replies": used, "drafts": used}


def estimate_cost(model: Optional[str], input_tokens: int, output_tokens: int,
                  cache_read: int = 0, cache_write: int = 0, largest_prompt: int = 0) -> Optional[float]:
    """Estimated cost in dollars. input_tokens includes any cache_read and cache_write tokens (as the
    MARS reports them); those are priced at the cache rates, the rest at the input price.
    largest_prompt: for a row that sums several requests (a GridScan lookup's rounds), the biggest single
    request, which decides Haiku 5.5's price tier (it applies per request); else input_tokens is used."""
    prices = MODEL_PRICES.get(model or "")
    if not prices:
        return None
    if model == "claude-haiku-5-5" and (largest_prompt or input_tokens or 0) > HAIKU_55_LONG_PROMPT:
        prices = HAIKU_55_LONG_PRICES
    read, write = max(cache_read or 0, 0), max(cache_write or 0, 0)
    plain = max((input_tokens or 0) - read - write, 0)
    inp = plain + read * CACHE_READ_FACTOR.get(model or "", 0.1) + write * CACHE_WRITE_FACTOR
    return round((inp * prices[0] + (output_tokens or 0) * prices[1]) / 1_000_000, 6)


def task_of(row: Dict[str, Any]) -> Optional[str]:
    if row.get("task"):
        return row["task"]
    session = str(row.get("session_id") or "")
    for prefix, task in _SESSION_TASKS:
        if session.startswith(prefix):
            return task
    return _PLATFORM_TASKS.get(row.get("platform") or "")


def work_label(row: Dict[str, Any]) -> str:
    task = task_of(row)
    label = TASK_LABELS.get(task or "", (row.get("platform") or "Claude call").capitalize())
    ref = row.get("ref")
    if ref and task in ("zendesk_summary", "zendesk_draft", "zendesk_reply", "ticket_agent"):
        return f"{label}, ticket #{ref}"
    if ref and task == "zendesk_spam_check":
        return f"{label} ({ref} tickets)"
    if ref and task in ("discord_reply", "discord_draft", "gridscan_lookup"):
        return f"{label} ({ref})"
    return label


def activity_row(row: Dict[str, Any], labels: Dict[str, str]) -> Dict[str, Any]:
    """One activity line for the UI. labels maps key_id to the key's label."""
    model = row.get("model_used") or row.get("model_attempted")
    in_tok, out_tok = row.get("input_tokens") or 0, row.get("output_tokens") or 0
    kid = row.get("key_id")
    return {
        "timestamp": row.get("timestamp"),
        "instance_id": row.get("instance_id"),
        "task": task_of(row),
        "work": work_label(row),
        "model": model,
        "input_tokens": in_tok,
        "output_tokens": out_tok,
        "cost": estimate_cost(model, in_tok, out_tok, row.get("cache_read_tokens") or 0,
                              row.get("cache_write_tokens") or 0,
                              row.get("largest_prompt_tokens") or 0) if row.get("success", True) else 0.0,
        "success": row.get("success", True),
        "error_type": row.get("error_type"),
        "used_fallback": bool(row.get("used_fallback")),
        "key_source": row.get("key_source"),
        "key_last4": row.get("key_last4"),
        "key_label": labels.get(kid) if kid else None,
        "user_id": row.get("user_id"),
    }


def totals(rows: Iterable[Dict[str, Any]], now: Optional[datetime] = None) -> Dict[str, Dict[str, Any]]:
    """Requests, tokens and estimated cost for today (UTC), the last 7 days and the last 30 days.
    rows are activity rows (activity_row output)."""
    now = now or datetime.now(timezone.utc)
    starts = {"today": now.replace(hour=0, minute=0, second=0, microsecond=0),
              "days_7": now - timedelta(days=7), "days_30": now - timedelta(days=30)}
    out = {k: {"requests": 0, "input_tokens": 0, "output_tokens": 0, "cost": 0.0, "unpriced": 0}
           for k in starts}
    for r in rows:
        try:
            ts = datetime.fromisoformat(str(r["timestamp"]).replace("Z", "+00:00"))
        except (KeyError, ValueError):
            continue
        for period, start in starts.items():
            if ts >= start:
                t = out[period]
                t["requests"] += 1
                t["input_tokens"] += r["input_tokens"]
                t["output_tokens"] += r["output_tokens"]
                if r["cost"] is None:
                    t["unpriced"] += 1
                else:
                    t["cost"] = round(t["cost"] + r["cost"], 6)
    return out


def totals_by(rows: Iterable[Dict[str, Any]], field: str, now: Optional[datetime] = None) -> List[Dict[str, Any]]:
    """totals() for each value of field (model: spec 054; user_id: spec 055). Most expensive over
    30 days first; rows without a value are grouped under None."""
    rows = list(rows)
    out = [{field: v, **totals([r for r in rows if r.get(field) == v], now)} for v in {r.get(field) for r in rows}]
    return sorted(out, key=lambda t: (-t["days_30"]["cost"], -t["days_30"]["requests"], str(t[field] or "~")))


def totals_by_model(rows: Iterable[Dict[str, Any]], now: Optional[datetime] = None) -> List[Dict[str, Any]]:
    """Spec 054: totals() for each model, so the cost of Haiku, Sonnet and Opus can be told apart."""
    return totals_by(rows, "model", now)


def without_cost(row: Dict[str, Any]) -> Dict[str, Any]:
    """Spec 055: a regular user's view shows tokens but no cost for now: every cost is 0."""
    return {**row, "cost": 0.0}


def key_summary(source: str, api_key: Optional[str], label: Optional[str]) -> Dict[str, Any]:
    """How a key is shown: never the key itself."""
    return {"source": source, "key_id": key_id(api_key), "last4": last4(api_key),
            "label": label or ("Server key" if source == "server" else None), "set": bool(api_key)}


def workspace_key(config: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    """The key a workspace's calls use now: its own (Bot Settings) or the server-wide key."""
    config = config or {}
    if config.get("api_key"):
        return key_summary("workspace", config["api_key"], config.get("api_key_label"))
    return key_summary("server", server_api_key(), server_key_label())


def labels_for(configs: Iterable[Dict[str, Any]],
               discord_configs: Iterable[Dict[str, Any]] = ()) -> Dict[str, str]:
    """key_id -> label, for the server key, every workspace key and every Discord key."""
    out: Dict[str, str] = {}
    server = server_api_key()
    if server:
        out[key_id(server)] = server_key_label()
    for c in configs:
        if c.get("api_key"):
            out.setdefault(key_id(c["api_key"]), c.get("api_key_label") or f"Workspace key …{last4(c['api_key'])}")
    for d in discord_configs:
        k = discord_key(d)
        if k:
            out.setdefault(key_id(k), d.get(DISCORD_LABEL_FIELD) or f"Discord key …{last4(k)}")
    for c in configs:
        k = zendesk_key(c)
        if k:
            out.setdefault(key_id(k), c.get(ZENDESK_LABEL_FIELD) or f"Zendesk key …{last4(k)}")
        k = gridscan_key(c)
        if k:
            out.setdefault(key_id(k), c.get(GRIDSCAN_LABEL_FIELD) or f"API Integrations key …{last4(k)}")
    return out


def since(days: int, now: Optional[datetime] = None) -> str:
    return ((now or datetime.now(timezone.utc)) - timedelta(days=days)).isoformat()


def keys_overview(configs: List[Dict[str, Any]], names: Dict[str, str],
                  rows: List[Dict[str, Any]],
                  discord_configs: Iterable[Dict[str, Any]] = ()) -> List[Dict[str, Any]]:
    """Super admin view: every key on the server, the workspaces using it now, and its last 30 days.
    rows are activity rows that carry instance_id and the raw key_id (activity_row + "key_id")."""
    keys: Dict[str, Dict[str, Any]] = {}
    server = server_api_key()
    if server:
        keys[key_id(server)] = {**key_summary("server", server, server_key_label()), "workspaces": []}
    for c in configs:
        k = c.get("api_key")
        kid = key_id(k) if k else key_id(server)
        if not kid:
            continue
        entry = keys.setdefault(kid, {**key_summary("workspace", k, c.get("api_key_label")), "workspaces": []})
        entry["workspaces"].append({"id": c.get("instance_id"), "name": names.get(c.get("instance_id"), c.get("instance_id")),
                                    "own_key": bool(k)})
    for d in discord_configs:
        k = discord_key(d)
        if not k:
            continue
        entry = keys.setdefault(key_id(k), {**key_summary("discord", k, d.get(DISCORD_LABEL_FIELD) or "Discord key"),
                                            "workspaces": []})
        entry["workspaces"].append({"id": d.get("instance_id"), "name": names.get(d.get("instance_id"), d.get("instance_id")),
                                    "own_key": True, "discord": True})
    for c in configs:
        k = zendesk_key(c)
        if not k:
            continue
        entry = keys.setdefault(key_id(k), {**key_summary("zendesk", k, c.get(ZENDESK_LABEL_FIELD) or "Zendesk key"),
                                            "workspaces": []})
        entry["workspaces"].append({"id": c.get("instance_id"), "name": names.get(c.get("instance_id"), c.get("instance_id")),
                                    "own_key": True, "zendesk": True})
    for c in configs:
        k = gridscan_key(c)
        if not k:
            continue
        entry = keys.setdefault(key_id(k), {**key_summary("gridscan", k, c.get(GRIDSCAN_LABEL_FIELD) or SOURCE_LABELS["gridscan"]),
                                            "workspaces": []})
        entry["workspaces"].append({"id": c.get("instance_id"), "name": names.get(c.get("instance_id"), c.get("instance_id")),
                                    "own_key": True, "gridscan": True})
    for kid, entry in keys.items():
        mine = [r for r in rows if r.get("key_id") == kid]
        entry["usage"] = totals(mine)["days_30"]
        entry["last_used"] = max((r["timestamp"] for r in mine), default=None)
    order = {"server": 0, "workspace": 1, "discord": 2, "zendesk": 3, "gridscan": 4}
    return sorted(keys.values(), key=lambda e: (order.get(e["source"], 3), (e["label"] or "").lower()))
