"""Spec 056: a Knowledge Base change makes cached ZD agent analyses stale, and Regenerate runs a fresh
one. No server, database, Zendesk or network:
    cd backend && python -m pytest tests/test_zd_analysis_fresh_unit.py -q"""
import asyncio
import os
import sys

import pytest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
for k, v in {"MONGO_URL": "mongodb://127.0.0.1:9/none", "DB_NAME": "none", "JWT_SECRET": "x",
             "ADMIN_EMAIL": "a@example.com", "ADMIN_PASSWORD": "x", "APP_MODE": "api"}.items():
    os.environ.setdefault(k, v)
import server  # noqa: E402
import ticket_agent_connection as ta  # noqa: E402

INST = "inst-1"


class Conn:
    """Records SQL; answers the write helpers like Postgres would, and keeps kb_revisions."""

    def __init__(self, pool):
        self.pool = pool

    async def execute(self, sql, *args):
        self.pool.sql.append(sql)
        if "kb_revisions" in sql:
            if self.pool.fail_bump:
                raise RuntimeError("db down")
            self.pool.revisions[args[0]] = self.pool.revisions.get(args[0], 0) + 1
            return "INSERT 0 1"
        if sql.strip().startswith("DELETE FROM knowledge_sources_index"):
            return "DELETE 1" if self.pool.found else "DELETE 0"
        return "OK"

    async def fetchrow(self, sql, *args):
        self.pool.sql.append(sql)
        if not self.pool.found:
            return None
        return {"id": args[0], "instance_id": args[1], "type": "faq", "title": "t", "content": "c", "tags": [],
                "priority": 0, "is_active": False, "url": None, "canonical_url": None, "filename": None,
                "created_at": None, "updated_at": None, "category": ""}

    async def fetchval(self, sql, *args):
        return self.pool.revisions.get(args[0])


class Pool:
    def __init__(self, found=True, fail_bump=False):
        self.sql, self.revisions, self.found, self.fail_bump = [], {}, found, fail_bump

    def acquire(self):
        pool = self

        class Ctx:
            async def __aenter__(self):
                return Conn(pool)

            async def __aexit__(self, *exc):
                return False
        return Ctx()


@pytest.fixture
def pool(monkeypatch):
    p = Pool()
    monkeypatch.setattr(server, "_paradedb_pool", p)

    async def no_chunks(*a, **k):
        return []
    monkeypatch.setattr(server, "_prepare_source_chunks", no_chunks)
    monkeypatch.setattr(server, "_write_source_chunks", no_chunks)
    monkeypatch.setattr(server, "_index_source_chunks", no_chunks)
    return p


def _run(coro):
    return asyncio.run(coro)


# ── Knowledge Base revision ──

def test_add_edit_and_delete_each_bump_the_revision(pool):
    async def main():
        assert await server._kb_revision(INST) == 0
        await server.upsert_knowledge_source_to_paradedb({"id": "s1", "instance_id": INST, "title": "t", "content": "c"})
        assert await server._kb_revision(INST) == 1
        await server._pg_update_source("s1", INST, {"is_active": False})
        assert await server._kb_revision(INST) == 2
        assert await server._pg_delete_source("s1", INST) is True
        return await server._kb_revision(INST)
    assert _run(main()) == 3
    assert pool.revisions == {INST: 3}  # other workspaces are untouched


def test_writes_that_change_nothing_do_not_bump(pool):
    pool.found = False

    async def main():
        assert await server._pg_update_source("missing", INST, {"is_active": False}) is None
        assert await server._pg_delete_source("missing", INST) is False
        return await server._kb_revision(INST)
    assert _run(main()) == 0


def test_a_failed_bump_does_not_fail_the_write(pool):
    pool.fail_bump = True
    doc = {"id": "s1", "instance_id": INST, "title": "t", "content": "c"}
    _run(server.upsert_knowledge_source_to_paradedb(doc))
    assert doc["parts"] == []


def test_revision_is_zero_without_a_database(monkeypatch):
    monkeypatch.setattr(server, "_paradedb_pool", None)
    assert _run(server._kb_revision(INST)) == 0
    _run(server._kb_bump_revision(INST))  # no error


# ── Cache key and cache ──

def test_the_revision_is_part_of_the_cache_key_but_not_the_payload():
    payload = {"instance_id": INST, "ticket": {"id": 1}, "api_key": "k"}
    assert ta.cache_key(payload, 1) != ta.cache_key(payload, 2)
    assert ta.cache_key(payload, 3) == ta.cache_key(dict(payload), 3)
    assert "kb_revision" not in payload


def test_fresh_runs_again_and_later_calls_reuse_the_new_result():
    calls = []

    async def run():
        calls.append(1)
        return {"n": len(calls)}

    async def main():
        cache = ta.AnalysisCache()
        first = await cache.get_or_run("k", run)
        again = await cache.get_or_run("k", run)
        regenerated = await cache.get_or_run("k", run, fresh=True)
        after = await cache.get_or_run("k", run)
        return first, again, regenerated, after
    assert _run(main()) == (({"n": 1}, True), ({"n": 1}, False), ({"n": 2}, True), ({"n": 2}, False))


def test_fresh_during_a_normal_run_waits_then_runs_once_more():
    calls, gate = [], None

    async def run():
        calls.append(1)
        n = len(calls)
        if n == 1:
            await gate.wait()
        return {"n": n}

    async def main():
        nonlocal gate
        gate = asyncio.Event()
        cache = ta.AnalysisCache()
        normal = asyncio.create_task(cache.get_or_run("k", run))
        await asyncio.sleep(0)
        fresh = asyncio.create_task(cache.get_or_run("k", run, fresh=True))
        await asyncio.sleep(0)
        gate.set()
        return await normal, await fresh
    assert _run(main()) == (({"n": 1}, True), ({"n": 2}, True))
    assert len(calls) == 2


def test_two_regenerates_at_once_share_one_run():
    calls = []

    async def run():
        calls.append(1)
        await asyncio.sleep(0.01)
        return {"n": len(calls)}

    async def main():
        cache = ta.AnalysisCache()
        await cache.get_or_run("k", run)
        return await asyncio.gather(cache.get_or_run("k", run, fresh=True), cache.get_or_run("k", run, fresh=True))
    (a, ran_a), (b, ran_b) = _run(main())
    assert a is b and sorted([ran_a, ran_b]) == [False, True] and len(calls) == 2


def test_a_normal_request_behind_a_failed_run_still_gets_the_error():
    async def run():
        await asyncio.sleep(0.01)
        raise ta.TicketAgentError("boom")

    async def main():
        cache = ta.AnalysisCache()
        return await asyncio.gather(cache.get_or_run("k", run), cache.get_or_run("k", run), return_exceptions=True)
    assert all(isinstance(r, ta.TicketAgentError) for r in _run(main()))


# ── Server: analysis and summary route ──

class FakeCollection:
    async def find_one(self, *a, **k):
        return None

    async def insert_one(self, *a, **k):
        return None


class FakeDb:
    def __getattr__(self, name):
        return FakeCollection()


@pytest.fixture
def agent(monkeypatch):
    runs = []

    async def analyze(payload, key=""):
        runs.append(payload)
        return {"run_id": f"r{len(runs)}", "summary": f"summary {len(runs)}", "model": "m", "solution": {}}
    monkeypatch.setattr(server, "db", FakeDb())
    monkeypatch.setattr(server, "_ticket_agent_cache", ta.AnalysisCache())
    monkeypatch.setattr(ta, "analyze", analyze)
    monkeypatch.setattr(ta, "usage", lambda result: (0, 0))
    revision = {"n": 0}

    async def kb_revision(instance_id):
        return revision["n"]
    monkeypatch.setattr(server, "_kb_revision", kb_revision)

    async def nothing(*a, **k):
        return []
    monkeypatch.setattr(server, "_zendesk_linked_source_ids", nothing)
    monkeypatch.setattr(server, "_zendesk_own_entry_ids", nothing)

    async def log(*a, **k):
        return None
    monkeypatch.setattr(server, "_log_llm_usage", log)
    return runs, revision


TICKET = {"id": 7, "subject": "s", "status": "open", "requester_id": 1, "description": "d"}


def test_a_kb_change_starts_a_new_analysis(agent):
    runs, revision = agent

    async def main():
        a = await server._ticket_agent_analysis(INST, TICKET, [], {})
        b = await server._ticket_agent_analysis(INST, TICKET, [], {})
        revision["n"] = 1
        c = await server._ticket_agent_analysis(INST, TICKET, [], {})
        return a, b, c
    a, b, c = _run(main())
    assert a is b and c["summary"] == "summary 2" and len(runs) == 2
    assert "kb_revision" not in runs[0]  # never sent to the agent
    assert a["analyzed_at"] and c["analyzed_at"]


def test_summary_route_regenerates_and_returns_the_analysis_time(agent, monkeypatch):
    runs, _ = agent

    async def ticket_request(instance_id, ticket_id, *a):
        return TICKET

    async def history(instance_id, ticket_id):
        return [{"id": 1, "author_id": 1, "created_at": "2026-12-22T10:00:00Z", "public": True, "body": "help"}]
    monkeypatch.setattr(server, "_zendesk_ticket_request", ticket_request)
    monkeypatch.setattr(server, "_zendesk_ticket_history", history)
    monkeypatch.setattr(ta, "uses_agent", lambda config: True)

    async def main():
        first = await server.zendesk_ticket_summary(7, instance_id=INST)
        cached = await server.zendesk_ticket_summary(7, instance_id=INST)
        fresh = await server.zendesk_ticket_summary(7, instance_id=INST, fresh=True)
        return first, cached, fresh
    first, cached, fresh = _run(main())
    assert first["summary"] == cached["summary"] == "summary 1"
    assert fresh["summary"] == "summary 2" and fresh["analyzed_at"] and len(runs) == 2
