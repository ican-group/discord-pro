"""Discord Drafts feed (spec 034): every member message is New, Answer this drafts on demand,
answered messages are Replied, and a reply to the bot's answer is a flagged follow-up with its context.
Spec 035: Answer this writes the reply with the live bot's own pipeline, greetings included."""
import asyncio
import copy
import os
import sys
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
for k, v in {"MONGO_URL": "mongodb://127.0.0.1:9/none", "DB_NAME": "none", "JWT_SECRET": "x",
             "ADMIN_EMAIL": "a@example.com", "ADMIN_PASSWORD": "x", "APP_MODE": "api"}.items():
    os.environ.setdefault(k, v)
import discord_draft_agent_connection as da  # noqa: E402


def _match(doc, q):
    for k, v in q.items():
        if k == "$or":
            if not any(_match(doc, sub) for sub in v):
                return False
            continue
        cur = doc
        for part in k.split("."):
            cur = cur.get(part) if isinstance(cur, dict) else None
        if isinstance(v, dict) and "$regex" in v:
            import re as _re
            if not isinstance(cur, str) or not _re.search(v["$regex"], cur):
                return False
        elif isinstance(v, dict) and "$in" in v:
            if cur not in v["$in"]:
                return False
        elif isinstance(v, dict) and "$ne" in v:
            if cur == v["$ne"]:
                return False
        elif cur != v:
            return False
    return True


class Cursor:
    def __init__(self, docs):
        self.docs = docs

    def sort(self, key, direction):
        self.docs.sort(key=lambda d: d.get(key) or "", reverse=direction < 0)
        return self

    def limit(self, n):
        self.docs = self.docs[:n]
        return self

    def __aiter__(self):
        async def gen():
            for d in self.docs:
                yield d
        return gen()


class FakeColl:
    def __init__(self):
        self.rows = {}

    async def create_index(self, *a, **k):
        pass

    async def update_one(self, q, update, upsert=False):
        doc = next((d for d in self.rows.values() if _match(d, q)), None)
        if doc is None:
            if not upsert:
                return SimpleNamespace(modified_count=0)
            doc = {"_id": q["_id"], **update.get("$setOnInsert", {})}
            self.rows[doc["_id"]] = doc
        doc.update(update.get("$set", {}))
        return SimpleNamespace(modified_count=1)

    async def update_many(self, q, update):
        for d in self.rows.values():
            if _match(d, q):
                d.update(update.get("$set", {}))

    async def find_one(self, q):
        doc = next((d for d in self.rows.values() if _match(d, q)), None)
        return copy.deepcopy(doc) if doc else None

    async def find_one_and_update(self, q, update):
        doc = next((d for d in self.rows.values() if _match(d, q)), None)
        if doc is None:
            return None
        before = copy.deepcopy(doc)
        doc.update(update.get("$set", {}))
        return before

    async def count_documents(self, q, limit=None):
        return sum(1 for d in self.rows.values() if _match(d, q))

    def find(self, q):
        return Cursor([copy.deepcopy(d) for d in self.rows.values() if _match(d, q)])


T0 = datetime(2026, 12, 10, 9, 0, tzinfo=timezone.utc)


class Channel:
    def __init__(self):
        self.id, self.name, self.messages = 55, "support", {}

    async def fetch_message(self, mid):
        if mid not in self.messages:
            raise LookupError(mid)
        return self.messages[mid]

    def history(self, limit, before):
        recent = sorted((m for m in self.messages.values() if m.created_at < before.created_at),
                        key=lambda m: m.created_at, reverse=True)[:limit]

        async def gen():
            for m in recent:
                yield m
        return gen()


def msg(channel, mid, author_id, text, minutes, reply_to=None, bot=False):
    author = SimpleNamespace(id=author_id, display_name=f"user{author_id}", name=f"user{author_id}", bot=bot, roles=[])
    m = SimpleNamespace(id=mid, channel=channel, guild=SimpleNamespace(id=1), author=author, content=text, mentions=[],
                        created_at=T0 + timedelta(minutes=minutes), jump_url=f"https://discord/{mid}",
                        reference=SimpleNamespace(message_id=reply_to, resolved=None) if reply_to else None)
    channel.messages[mid] = m
    return m


def test_ingest_lists_and_counts():
    store, ch = da.DraftStore(FakeColl()), Channel()
    run = asyncio.run
    run(store.ingest("i", msg(ch, 1, 7, "How do I redeem?", 0)))
    run(store.ingest("i", msg(ch, 1, 7, "How do I redeem?", 0)))       # the same message twice: one item
    run(store.ingest("i", msg(ch, 2, 8, "thanks!", 1)))
    items = run(store.list("i", "open"))
    assert [x["trigger_preview"] for x in items] == ["thanks!", "How do I redeem?"]
    assert items[0]["state"] == "new" and not items[0]["has_draft"] and not items[0]["follow_up"]
    assert run(store.counts("i")) == {"new": 0, "replies": 0, "follow_ups": 0, "open": 2, "replied": 0}


def test_no_reply_needed_staff_reply_and_post_move_to_replied():
    store, ch = da.DraftStore(FakeColl()), Channel()
    run = asyncio.run
    for mid, text in ((1, "q1"), (2, "thanks"), (3, "q3")):
        run(store.ingest("i", msg(ch, mid, 7, text, mid)))
    run(store.dismiss("i", da.draft_key("i", "2"), "Ann"))
    run(store.mark_answered("i", da.draft_key("i", "3"), "Bob", "Here you go", "900"))
    assert run(store.claim_for_post("i", da.draft_key("i", "1"), "Ann"))
    run(store.mark_posted("i", da.draft_key("i", "1"), "Ann", "Reply text", "901"))
    replied = {x["trigger_preview"]: x for x in run(store.list("i", "replied"))}
    assert replied["thanks"]["reply_kind"] == "no_reply" and replied["thanks"]["dismiss_reason"] == "No reply needed"
    assert replied["q3"]["reply_kind"] == "discord" and replied["q3"]["replied_by"] == "Bob"
    assert replied["q1"]["reply_kind"] == "posted" and replied["q1"]["reply_preview"] == "Reply text"
    assert run(store.counts("i"))["new"] == 0
    assert run(store.mark_answered("i", da.draft_key("i", "1"), "Bob", "late", "902")) is None   # already replied
    run(store.restore("i", da.draft_key("i", "2")))
    assert [x["trigger_preview"] for x in run(store.list("i", "open"))] == ["thanks"]


def test_answer_keeps_the_message_and_stores_the_draft():
    store, ch = da.DraftStore(FakeColl()), Channel()
    run = asyncio.run
    run(store.ingest("i", msg(ch, 1, 7, "How do I redeem?", 0)))
    result = {"status": "draft", "trigger": {"id": "1", "content": "rewritten"}, "draft": {"reply": "Do X."},
              "analysis": {"summary": "Asks how to redeem."}}
    doc = run(store.replace_result("i", da.draft_key("i", "1"), result))
    assert doc["draft_reply"] == "Do X." and doc["trigger"]["content"] == "How do I redeem?" and doc["state"] == "new"
    skipped = run(store.replace_result("i", da.draft_key("i", "1"), {"status": "skipped", "draft": {"reason": "Small talk."}}))
    assert "wouldn't reply" in skipped["regenerate_note"] and "No reply needed" in skipped["regenerate_note"]


def test_reply_chain_gives_a_follow_up_its_earlier_question_and_answer():
    ch = Channel()
    question = msg(ch, 1, 7, "How do I redeem?", 0)
    for n in range(2, 60):                                            # lots of chatter in between
        msg(ch, n, 9, f"chatter {n}", n)
    answer = msg(ch, 100, 999, "Use the redemption page.", 70, reply_to=1, bot=True)
    follow = msg(ch, 101, 7, "It says no thaws?", 71, reply_to=100)
    chain = asyncio.run(da.reply_chain(follow))
    assert [m.id for m in chain] == [100, 1]
    payload = asyncio.run(da.build_payload("i", follow, limit=5))
    ids = [m["id"] for m in payload["messages"]]
    assert "1" in ids and "100" in ids and ids[-1] == "101"            # beyond the 5-message history, still included
    assert ids.index("1") < ids.index("100")                           # in time order
    assert question and answer


def test_feed_ingest_flags_a_follow_up_to_the_bots_answer(monkeypatch):
    import server
    store, ch = da.DraftStore(FakeColl()), Channel()
    monkeypatch.setattr(server, "_draft_store", store)
    monkeypatch.setattr(server, "_shared_discord_client", SimpleNamespace(user=SimpleNamespace(id=999)))
    run = asyncio.run
    run(server._feed_ingest(msg(ch, 1, 7, "How do I redeem?", 0), "i", {}))
    run(store.mark_posted("i", da.draft_key("i", "1"), "Ann", "Use the redemption page.", "100"))
    msg(ch, 100, 999, "Use the redemption page.", 5, reply_to=1, bot=True)
    run(server._feed_ingest(msg(ch, 101, 7, "It says no thaws?", 6, reply_to=100), "i", {}))
    run(server._feed_ingest(msg(ch, 102, 8, "unrelated", 7, reply_to=1), "i", {}))   # a reply, not to the bot
    new = {x["trigger_preview"]: x for x in run(store.list("i", "open"))}
    assert new["It says no thaws?"]["follow_up"] and not new["unrelated"]["follow_up"]
    doc = run(store.get("i", da.draft_key("i", "101")))
    assert doc["follow_up_of"] == da.draft_key("i", "1") and doc["reference_id"] == "100"
    assert run(store.counts("i"))["follow_ups"] == 1


def test_answer_this_uses_the_live_bots_pipeline(monkeypatch):
    """A greeting, a question and a follow-up all get the reply the live bot would give, written by
    _discord_reply (same persona, tone, model and key), kept out of the bot's memory until posted."""
    import server
    calls = []

    async def live_reply(instance_id, cfg, text, session_id, **kw):
        calls.append({"text": text, "session": session_id, **kw})
        return None if text == "lol" else f"live answer to {text}"

    async def bot_config(*a, **k):
        return {"model": "claude-sonnet-5-5"}
    monkeypatch.setattr(server, "_discord_reply", live_reply)
    monkeypatch.setattr(server, "db", SimpleNamespace(bot_config=SimpleNamespace(find_one=bot_config)))
    monkeypatch.setattr(server, "_shared_discord_client", SimpleNamespace(user=SimpleNamespace(id=999)))
    ch, run = Channel(), asyncio.run
    hello = msg(ch, 1, 7, "hello", 0)
    result = run(server._bot_draft("i", {}, hello, ""))
    assert result["status"] == "draft" and result["draft"]["reply"] == "live answer to hello"
    assert calls[-1]["task"] == "discord_draft" and calls[-1]["remember"] is False and calls[-1]["seed"] is None
    assert calls[-1]["session"] == "discord_7" and calls[-1]["is_dm"] is False
    assert result["conversation"]["included"][-1]["is_trigger"] and result["model"] == "claude-sonnet-5-5"

    msg(ch, 2, 7, "<@999> how do I redeem?", 1)
    msg(ch, 100, 999, "Use the redemption page.", 2, reply_to=2, bot=True)
    follow = msg(ch, 101, 7, "It says no thaws?", 3, reply_to=100)
    run(server._bot_draft("i", {}, follow, ""))
    assert calls[-1]["seed"] == [{"role": "user", "content": "how do I redeem?"},
                                 {"role": "assistant", "content": "Use the redemption page."}]

    silent = run(server._bot_draft("i", {}, msg(ch, 3, 8, "lol", 4), ""))       # passive mode: the bot stays silent
    assert silent["status"] == "skipped" and "passive mode" in silent["draft"]["reason"]


def test_draft_isnt_remembered_until_posted(monkeypatch):
    import server

    class Session:
        def __init__(self, api_key, model, system_message):
            self.messages = [{"role": "system", "content": system_message}]

        async def send_message(self, text, effort=None):
            self.messages += [{"role": "user", "content": text}, {"role": "assistant", "content": "hi!"}]
            return "hi!", 10, 5

    async def no_log(*a, **k):
        pass
    monkeypatch.setattr(server, "_ChatSession", Session)
    monkeypatch.setattr(server, "_log_llm_usage", no_log)
    monkeypatch.setattr(server, "llm_sessions", {})
    run = asyncio.run
    seed = [{"role": "user", "content": "q"}, {"role": "assistant", "content": "a"}]
    assert run(server.call_claude("discord_7", "hello", "sys", instance_id="i", instance_api_key="k",
                                  remember=False, seed=seed)) == "hi!"
    (key, session), = server.llm_sessions.items()
    assert [m["content"] for m in session.messages[1:]] == ["q", "a"]          # seeded, the draft not kept
    run(server.call_claude("discord_7", "again", "sys", instance_id="i", instance_api_key="k", remember=False, seed=seed))
    assert [m["content"] for m in session.messages[1:]] == ["q", "a"]          # the seed isn't added twice
    run(server._remember_discord_exchange("i", "7", "hello", "Hi there!"))
    assert [m["content"] for m in session.messages[-2:]] == ["hello", "Hi there!"]



def test_new_is_mentions_and_replies_is_replies_to_the_bot(monkeypatch):
    """Spec 037: New lists open messages that @mention the bot (flagged when stored, or with the mention
    in their text for older ones); Replies lists open Replies to the bot's messages."""
    import server
    store, ch = da.DraftStore(FakeColl()), Channel()
    monkeypatch.setattr(server, "_draft_store", store)
    me = SimpleNamespace(id=999)
    monkeypatch.setattr(server, "_shared_discord_client", SimpleNamespace(user=me))
    run = asyncio.run
    mention = msg(ch, 1, 7, "<@999> where are my tokens?", 0)
    mention.mentions = [me]
    run(server._feed_ingest(mention, "i", {}))
    run(server._feed_ingest(msg(ch, 2, 8, "just chatting", 1), "i", {}))
    msg(ch, 100, 999, "Use the redemption page.", 2, bot=True)
    run(server._feed_ingest(msg(ch, 3, 7, "It says no thaws?", 3, reply_to=100), "i", {}))
    old = msg(ch, 4, 9, "hey <@!999> help", 4)
    run(store.ingest("i", old))                                        # stored before the flag existed
    new = [x["trigger_preview"] for x in run(store.list("i", "new", bot_id="999"))]
    assert sorted(new) == ["<@999> where are my tokens?", "hey <@!999> help"]
    assert [x["trigger_preview"] for x in run(store.list("i", "replies"))] == ["It says no thaws?"]
    counts = run(store.counts("i", bot_id="999"))
    assert counts["new"] == 2 and counts["replies"] == counts["follow_ups"] == 1 and counts["open"] == 4


def test_feed_message_marks_role_mentions_and_replies_to_the_bot():
    ch = Channel()
    me = SimpleNamespace(id=999)
    member = msg(ch, 5, 7, "<@999> hi", 0)
    member.mentions = [me]
    member.attachments = [SimpleNamespace(filename="shot.png")]
    view = da.feed_message(member, "", "999", {"_id": "k", "state": "new", "agent_status": "draft"},
                           {"id": "100", "author_name": "Bot", "is_me": True, "content": "Use the page."})
    assert view["role"] == "user" and view["mentions_bot"] and view["replies_to_bot"]
    assert view["attachments"] == ["shot.png"] and view["draft"]["has_draft"] and view["draft"]["state"] == "new"
    bot = da.feed_message(msg(ch, 6, 999, "hello", 1, bot=True), "", "999", None)
    assert bot["role"] == "bot" and bot["is_me"] and bot["draft"] is None and not bot["mentions_bot"]
