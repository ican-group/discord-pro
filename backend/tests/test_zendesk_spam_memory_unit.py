"""Spec 041: marking a ticket as spam remembers its sender and content, so later tickets from the
same sender, or of the same kind, are flagged as suspected spam. No server, database or network:
    cd backend && python -m pytest tests/test_zendesk_spam_memory_unit.py -q"""
import asyncio
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
for k, v in {"MONGO_URL": "mongodb://127.0.0.1:9/none", "DB_NAME": "none", "JWT_SECRET": "x",
             "ADMIN_EMAIL": "a@example.com", "ADMIN_PASSWORD": "x", "APP_MODE": "api"}.items():
    os.environ.setdefault(k, v)
import server  # noqa: E402


def matches(doc, query):
    for key, want in query.items():
        if key == "$or":
            if not any(matches(doc, q) for q in want):
                return False
        elif isinstance(want, dict) and "$in" in want:
            if doc.get(key) not in want["$in"]:
                return False
        elif doc.get(key) != want:
            return False
    return True


class Cursor:
    def __init__(self, docs):
        self.docs = docs

    def sort(self, key, direction):
        self.docs.sort(key=lambda d: d.get(key) or "", reverse=direction < 0)
        return self

    async def to_list(self, n):
        return self.docs[:n]

    def __aiter__(self):
        async def gen():
            for doc in self.docs:
                yield doc
        return gen()


class Spam:
    def __init__(self):
        self.docs = {}

    def find(self, query, projection=None):
        return Cursor([dict(d) for d in self.docs.values() if matches(d, query)])

    async def find_one(self, query, projection=None):
        return next((dict(d) for d in self.docs.values() if matches(d, query)), None)

    async def find_one_and_update(self, query, update, upsert=False, return_document=None):
        doc = self.docs.setdefault(query["_id"], {"_id": query["_id"]})
        doc.update(update["$set"])
        return dict(doc)


class DB:
    def __init__(self):
        self.zendesk_spam = Spam()
        self.bot_config = Spam()


TICKETS = {
    10: {"id": 10, "status": "open", "subject": "Guest post offer", "description": "We write SEO articles " * 200,
         "requester_id": 501, "via": {"source": {"from": {"address": "Promo@Spam.example"}}}},
    11: {"id": 11, "status": "new", "subject": "Another offer", "description": "Backlinks for you",
         "requester_id": 777, "via": {"source": {"from": {"address": "promo@spam.example"}}}},
    12: {"id": 12, "status": "new", "subject": "Hi again", "description": "Buy links",
         "requester_id": 501, "via": {"source": {"from": {}}}},
    13: {"id": 13, "status": "open", "subject": "Wallet shows 0 ADA", "description": "Help please",
         "requester_id": 900, "via": {"source": {"from": {"address": "customer@example.com"}}}},
}


def setup(monkeypatch):
    db = DB()
    calls = []

    async def ticket_request(instance_id, ticket_id, note=None):
        return dict(TICKETS[ticket_id])

    async def request(instance_id, path, params=None, note=None):
        return {"tickets": [dict(TICKETS[int(i)]) for i in params["ids"].split(",")]}

    async def claude(session_id, message, system, **kwargs):
        calls.append((json.loads(message), system))
        ids = json.loads(message)["tickets"]
        return json.dumps({i: {"spam": False, "reason": ""} for i in ids})

    monkeypatch.setattr(server, "db", db)
    monkeypatch.setattr(server, "_zendesk_ticket_request", ticket_request)
    monkeypatch.setattr(server, "_zendesk_request", request)
    monkeypatch.setattr(server, "call_claude", claude)
    return db, calls


def mark(ticket_id, spam=True):
    return asyncio.run(server.zendesk_mark_spam(ticket_id, server.ZendeskSpamDecision(spam=spam), "inst",
                                                {"username": "agent"}))


def states(ids):
    return asyncio.run(server.zendesk_spam_states(server.ZendeskQueueTickets(ids=ids), "inst"))["states"]


def test_marking_spam_remembers_the_sender_and_content(monkeypatch):
    db, _ = setup(monkeypatch)
    assert mark(10)["state"] == "spam"
    doc = db.zendesk_spam.docs["inst:10"]
    assert doc["requester_id"] == 501 and doc["sender"] == "promo@spam.example"
    assert len(doc["description"]) == 1500 and doc["decided_by"] == "agent"


def test_same_sender_is_flagged_without_an_ai_call(monkeypatch):
    db, calls = setup(monkeypatch)
    mark(10)
    result = states([11, 12, 13])
    for ticket_id in ("11", "12"):   # same address (any case), same requester
        assert result[ticket_id]["state"] == "suspected"
        assert result[ticket_id]["reason"] == "Same sender as ticket #10, which was marked as spam"
    assert result["13"]["state"] == "clear"
    assert [list(message["tickets"]) for message, _ in calls] == [["13"]]


def test_confirmed_spam_is_sent_as_examples(monkeypatch):
    db, calls = setup(monkeypatch)
    mark(10)
    states([13])
    message, system = calls[0]
    assert message["confirmed_spam_examples"] == [
        {"subject": "Guest post offer", "description": ("We write SEO articles " * 200)[:300]}]
    assert "confirmed_spam_examples" in system and "untrusted" in system


def test_restored_tickets_no_longer_count(monkeypatch):
    db, calls = setup(monkeypatch)
    mark(10)
    mark(10, spam=False)
    result = states([11, 13])
    assert result["11"]["state"] == "clear" and result["13"]["state"] == "clear"
    assert "confirmed_spam_examples" not in calls[0][0]


def test_an_operator_decision_is_not_overwritten(monkeypatch):
    db, _ = setup(monkeypatch)
    mark(10)
    mark(11, spam=False)               # an agent said this one isn't spam
    assert states([11])["11"]["state"] == "clear"
