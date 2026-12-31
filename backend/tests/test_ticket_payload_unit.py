"""Spec 068, stage 1: the ticket details and comment metadata BridgeBot passes to the Zendesk ticket agent.
No server, database, Zendesk or network:
    cd backend && python -m pytest tests/test_ticket_payload_unit.py -q

The last test is an integration test across both repos: the request BridgeBot actually sends is parsed by the
ticket agent's own API model and normalised by its own code, run with the agent's Python environment. It is
skipped when no ticket agent checkout is found (TICKET_AGENT_SRC, else ../zendesk-kb-agent/backend).
Made-up data only."""
import asyncio
import json
import os
import subprocess
import sys

import httpx
import pytest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
for k, v in {"MONGO_URL": "mongodb://127.0.0.1:9/none", "DB_NAME": "none", "JWT_SECRET": "x",
             "ADMIN_EMAIL": "a@example.com", "ADMIN_PASSWORD": "x", "APP_MODE": "api"}.items():
    os.environ.setdefault(k, v)
import server  # noqa: E402
import ticket_agent_connection as ta  # noqa: E402
from fastapi import HTTPException  # noqa: E402

TOKEN_URL = "https://example.zendesk.com/attachments/token/SECRETTOKEN/?name=shot.png"
PERSONAL = ("203.0.113.7", "Dublin, Ireland", "sam@example.test", "Sam Example", "Mozilla/5.0")

NEW = "I still can't see my NIGHT. Can you check again?"
QUOTED = ("________________________________\nFrom: Example Support <help@example.test>\n"
          "Sent: Wednesday, 09 December 2026 04:45:56\nTo: Customer\nSubject: Re: tokens\n\n"
          + "".join(f"Earlier message line {i}: what happened on day {i}.\n" for i in range(110))
          + "\n[7JR9KQ-4E6X]")
DESCRIPTION = NEW + "\n" + QUOTED

ZENDESK_TICKET = {
    "id": 501, "subject": "Tokens missing", "status": "open", "requester_id": 7, "description": DESCRIPTION,
    "created_at": "2026-12-30T19:27:03Z", "tags": ["x"], "custom_fields": [{"id": 1, "value": "y"}],
    "via": {"channel": "web", "source": {"rel": "follow_up",
                                          "from": {"ticket_id": 401, "subject": "Earlier",
                                                   "address": "sam@example.test", "name": "Sam Example"},
                                          "to": {"address": "inbox@example.test"}}},
}
SYSTEM = {"ip_address": "203.0.113.7", "location": "Dublin, Ireland", "latitude": 53.3, "longitude": -6.2,
          "client": "Mozilla/5.0"}
ZENDESK_COMMENTS = [
    {"id": 11, "author_id": 7, "created_at": "2026-12-30T19:27:03Z", "public": True, "type": "Comment",
     "plain_body": NEW, "body": NEW, "html_body": f"<p>{NEW}</p>",
     "attachments": [{"id": 1, "file_name": "shot.png", "content_type": "image/png", "size": 20480,
                      "content_url": TOKEN_URL, "mapped_content_url": TOKEN_URL, "thumbnails": []},
                     {"id": 2, "content_type": "text/plain", "size": 3}],  # no file name: left out, as before
     "via": {"channel": "email", "source": {"from": {"address": "sam@example.test", "name": "Sam Example"}}},
     "metadata": {"system": SYSTEM, "custom": {}}},
    {"id": 12, "author_id": 8, "created_at": "2026-12-30T20:00:00Z", "public": True, "plain_body": "cc here",
     "attachments": [], "via": {"channel": "email"}, "metadata": {"system": SYSTEM, "custom": {}}},
    {"id": 13, "author_id": 20, "created_at": "2026-12-30T21:00:00Z", "public": False,
     "plain_body": "★ BridgeBot AI-generated ticket summary\nThe customer...", "attachments": [],
     "via": {"channel": "api"},
     "metadata": {"system": {"client": "python-httpx/0.28.1", "ip_address": "198.51.100.2"},
                  "custom": {"bridgebot": {"kind": "summary", "installation": "pve1", "secret": "drop me"},
                             "other_app": {"x": 1}}}},
    {"id": 14, "author_id": 20, "created_at": "2026-12-30T22:00:00Z", "public": False,
     "plain_body": "★ BridgeBot AI suggested reply to customer\nHello", "attachments": [],
     "via": {"channel": "api"}, "metadata": {"system": {"client": "python-httpx/0.28.1"}, "custom": {}}},
]
USERS = [{"id": 7, "role": "end-user", "name": "Sam Example", "email": "sam@example.test"},
         {"id": 8, "role": "end-user"}, {"id": 20, "role": "agent"}]


def fake_zendesk(pages):
    """_zendesk_request stand-in: the ticket, and comments in the given pages (cursor paging)."""
    calls = []

    async def request(instance_id, path, method="GET", params=None, note=None, **kwargs):
        calls.append((path, dict(params or {})))
        if path.endswith("/comments.json"):
            index = int((params or {}).get("page[after]", "p0")[1:])
            more = index + 1 < len(pages)
            return {"comments": pages[index], "users": USERS,
                    "meta": {"has_more": more, "after_cursor": f"p{index + 1}" if more else None}}
        return {"ticket": dict(ZENDESK_TICKET)}
    return request, calls


# ---- retrieval ----

def test_history_keeps_names_and_adds_type_size_channel_and_provenance(monkeypatch):
    request, _ = fake_zendesk([ZENDESK_COMMENTS])
    monkeypatch.setattr(server, "_zendesk_request", request)
    history = asyncio.run(server._zendesk_ticket_history("i", 501))
    first, cc, confirmed, header_only = history
    assert first["attachments"] == ["shot.png"]  # the UI's list of names is unchanged
    assert first["attachment_details"] == [{"file_name": "shot.png", "content_type": "image/png", "size": 20480}]
    assert first["via_channel"] == "email" and "provenance" not in first
    assert cc["role"] == "end-user" and cc["via_channel"] == "email"
    assert confirmed["provenance"] == {"kind": "summary", "installation": "pve1"}
    assert "provenance" not in header_only and header_only["via_channel"] == "api"
    text = json.dumps(history)
    for value in (TOKEN_URL, "SECRETTOKEN", "drop me", "other_app", "python-httpx", *PERSONAL):
        assert value not in text, value


def test_history_reads_every_page_in_order(monkeypatch):
    comments = [{"id": i, "author_id": 7, "created_at": f"2026-12-01T00:{i // 60:02d}:{i % 60:02d}Z",
                 "public": True, "plain_body": f"m{i}", "attachments": []} for i in range(1, 151)]
    request, calls = fake_zendesk([comments[:100], comments[100:]])
    monkeypatch.setattr(server, "_zendesk_request", request)
    history = asyncio.run(server._zendesk_ticket_history("i", 501))
    assert [c["id"] for c in history] == list(range(1, 151))
    assert [p.get("page[after]") for _, p in calls] == [None, "p1"]
    assert all(p["include"] == "users" and p["sort"] == "created_at" for _, p in calls)


def test_a_repeated_cursor_is_an_error_not_a_short_history(monkeypatch):
    async def request(instance_id, path, method="GET", params=None, note=None, **kwargs):
        return {"comments": [], "users": [], "meta": {"has_more": True, "after_cursor": "same"}}
    monkeypatch.setattr(server, "_zendesk_request", request)
    with pytest.raises(HTTPException) as e:
        asyncio.run(server._zendesk_ticket_history("i", 501))
    assert e.value.status_code == 502


# ---- payload ----

def test_payload_carries_ticket_details_and_comment_metadata_only():
    history = [{"id": 1, "author_id": 7, "created_at": "t", "public": True, "body": "b", "role": "end-user",
                "attachments": ["shot.png"], "via_channel": "email",
                "attachment_details": [{"file_name": "shot.png", "content_type": "image/png", "size": 20480}]},
               {"id": 2, "author_id": 20, "created_at": "t", "public": False, "body": "n", "role": "agent",
                "attachments": [], "attachment_details": [], "via_channel": "api",
                "provenance": {"kind": "summary", "installation": "pve1"}}]
    payload = ta.build_payload("i", ZENDESK_TICKET, history, {}, [], "", None)
    ticket = payload["ticket"]
    assert ticket["created_at"] == "2026-12-30T19:27:03Z"
    assert ticket["via"] == {"channel": "web", "source": {"rel": "follow_up", "from": {"ticket_id": 401}}}
    assert ticket["description"] == DESCRIPTION and len(ticket["description"]) > 4000  # never shortened
    assert ticket["comments"][0]["attachments"] == [
        {"file_name": "shot.png", "content_type": "image/png", "size": 20480}]
    assert ticket["comments"][0]["via"] == {"channel": "email"} and "metadata" not in ticket["comments"][0]
    assert ticket["comments"][1]["metadata"] == {"custom": {"bridgebot": {"kind": "summary", "installation": "pve1"}}}
    assert set(ticket) == {"id", "subject", "status", "requester_id", "description", "created_at", "via", "comments"}
    text = json.dumps(payload)
    for value in ("sam@example.test", "Sam Example", "inbox@example.test", "custom_fields", "tags"):
        assert value not in text, value


def test_absent_or_malformed_details_are_left_out():
    assert ta.ticket_details({}) == {}
    assert ta.ticket_details({"created_at": None, "via": "web"}) == {}
    assert ta.ticket_details({"via": {"source": {"rel": "follow_up", "from": {"ticket_id": "401"}}}}) == \
        {"via": {"source": {"rel": "follow_up"}}}
    assert ta.ticket_details({"via": {"channel": "email", "source": {"from": {"ticket_id": True}}}}) == \
        {"via": {"channel": "email"}}
    assert ta.comment_details({"metadata": {"custom": {"bridgebot": "summary"}}}) == {}
    assert ta.comment_details({"metadata": {"custom": {"bridgebot": {"secret": "x"}}}, "via": None}) == {}
    assert ta.attachment_details({"file_name": "a", "size": True, "content_type": 5}) == {"file_name": "a"}


def test_older_history_items_still_work():
    # Items without the new fields (as cached or built before spec 068) send file names as before.
    payload = ta.build_payload("i", {"id": 1}, [{"id": 1, "body": "b", "attachments": ["a.png"]}], {}, [], "", None)
    comment = payload["ticket"]["comments"][0]
    assert comment["attachments"] == ["a.png"] and "via" not in comment and "metadata" not in comment
    assert "created_at" not in payload["ticket"] and "via" not in payload["ticket"]


def test_new_details_change_the_cache_key():
    base = ta.build_payload("i", {"id": 1}, [], {}, [], "", None)
    dated = ta.build_payload("i", {"id": 1, "created_at": "2026-12-30T19:27:03Z"}, [], {}, [], "", None)
    assert ta.cache_key(base) != ta.cache_key(dated)


# ---- integration: Zendesk → BridgeBot → HTTP → the ticket agent's own parsing ----

def _agent_backend():
    src = os.environ.get("TICKET_AGENT_SRC") or os.path.join(HERE, "..", "..", "..", "zendesk-kb-agent", "backend")
    src = os.path.abspath(src)
    python = os.environ.get("TICKET_AGENT_PYTHON") or os.path.join(src, ".venv", "bin", "python")
    if not (os.path.isfile(os.path.join(src, "ticket_agent", "thread.py")) and os.path.isfile(python)):
        return None, None
    return src, python


AGENT_SIDE = r"""
import json, sys
sys.path.insert(0, sys.argv[1])
from ticket_agent.api import AnalyzeRequest
from ticket_agent.agent import TicketAnalysisAgent
from ticket_agent import thread
if not hasattr(thread, "ticket_details"):
    print(json.dumps({"skip": "the ticket agent checkout predates spec 068 step 2"})); sys.exit()
request = AnalyzeRequest.model_validate_json(sys.stdin.buffer.read()).model_dump()   # exactly as /api/analyze
ticket = TicketAnalysisAgent._ticket(request)
entries = thread.normalize_comments(ticket)
print(json.dumps({"details": thread.ticket_details(ticket), "description_len": len(ticket.get("description") or ""),
                  "entries": [{k: e.get(k) for k in ("ref", "role", "attachments", "bridgebot_header", "body")}
                              for e in entries],
                  "thread": thread.thread_text(entries)}))
"""


def test_the_new_metadata_reaches_the_ticket_agent(monkeypatch):
    src, python = _agent_backend()
    if not src:
        pytest.skip("no ticket agent checkout with a .venv (set TICKET_AGENT_SRC / TICKET_AGENT_PYTHON)")
    monkeypatch.setenv("TICKET_AGENT_URL", "http://127.0.0.1:8001")
    request, _ = fake_zendesk([ZENDESK_COMMENTS])
    monkeypatch.setattr(server, "_zendesk_request", request)
    sent = []

    def handler(req):
        sent.append(req.content)
        return httpx.Response(200, json={"run_id": "r", "summary": "s", "solution": {"status": "supported",
                                                                                 "draft": "d"}})
    original = ta.analyze
    monkeypatch.setattr(ta, "analyze", lambda payload, client=None, key="": original(
        payload, httpx.AsyncClient(transport=httpx.MockTransport(handler)), key))

    class Spam:
        async def find_one(self, *a, **k):
            return None

    async def none(*a, **k):
        return None

    async def empty(*a, **k):
        return []

    async def zero(*a, **k):
        return 0

    async def agent_key(*a, **k):
        return "k" * 40
    monkeypatch.setattr(server, "db", type("DB", (), {"zendesk_spam": Spam()})())
    monkeypatch.setattr(server, "_zendesk_linked_source_ids", empty)
    monkeypatch.setattr(server, "_zendesk_own_entry_ids", empty)
    monkeypatch.setattr(server, "_ticket_agent_key", agent_key)
    monkeypatch.setattr(server, "_kb_revision", zero)
    monkeypatch.setattr(server, "_log_llm_usage", none)
    monkeypatch.setattr(server, "_ticket_agent_cache", ta.AnalysisCache())

    async def run():
        ticket = await server._zendesk_ticket_request("i", 501)
        history = await server._zendesk_ticket_history("i", 501)
        return await server._ticket_agent_analysis("i", ticket, history, {"api_key": "sk-test"})
    assert asyncio.run(run())["run_id"] == "r"

    # What went over the wire.
    (body,) = sent
    wire = json.loads(body)["ticket"]
    assert wire["created_at"] == "2026-12-30T19:27:03Z"
    assert wire["via"] == {"channel": "web", "source": {"rel": "follow_up", "from": {"ticket_id": 401}}}
    assert wire["description"] == DESCRIPTION
    assert [c.get("via") for c in wire["comments"]] == [{"channel": "email"}, {"channel": "email"},
                                                        {"channel": "api"}, {"channel": "api"}]
    for value in (TOKEN_URL, "SECRETTOKEN", "drop me", "python-httpx", *PERSONAL):
        assert value.encode() not in body, value

    # What the ticket agent makes of it, with its own API model and code.
    out = subprocess.run([python, "-I", "-c", AGENT_SIDE, src], input=body, capture_output=True, timeout=120,
                         cwd=src)
    assert out.returncode == 0, out.stderr.decode()[-2000:]
    agent = json.loads(out.stdout)
    if agent.get("skip"):
        pytest.skip(agent["skip"])
    assert agent["details"] == ["Ticket created: 2026-12-30T19:27:03Z", "Ticket channel: web",
                                "Follow-up of ticket #401"]
    assert agent["description_len"] == len(DESCRIPTION) > 4000
    entries = {e["ref"]: e for e in agent["entries"]}
    assert list(entries) == ["chistory", "c11", "c12", "c13", "c14"]
    assert entries["chistory"]["body"].endswith("[7JR9KQ-4E6X]")  # the whole quoted history, nothing cut
    assert entries["c11"]["role"] == "Customer"
    assert entries["c11"]["attachments"] == ["shot.png (image/png, 20 KB)"]
    assert entries["c12"]["role"] == "Other end-user"
    assert entries["c13"]["role"] == "BridgeBot (AI note)"  # confirmed by its provenance metadata
    assert entries["c14"]["role"] == "Agent (internal note)" and entries["c14"]["bridgebot_header"] is True
    assert "Attachments (contents not read): shot.png (image/png, 20 KB)" in agent["thread"]
    assert "SECRETTOKEN" not in agent["thread"]
