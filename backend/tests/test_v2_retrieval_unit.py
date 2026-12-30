"""Bot answers take their knowledge from GridScan Agent V2 when KB_RETRIEVAL_BACKEND=v2, with no
fall back to the database; the previous direct search (rollback) only uses public knowledge.
No server, database or network needed:
    cd backend && python -m pytest tests/test_v2_retrieval_unit.py -q"""
import asyncio
import os
import sys
from types import SimpleNamespace

import httpx
import pytest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
for k, v in {"MONGO_URL": "mongodb://127.0.0.1:9/none", "DB_NAME": "none", "JWT_SECRET": "x",
             "ADMIN_EMAIL": "a@example.com", "ADMIN_PASSWORD": "x", "APP_MODE": "api"}.items():
    os.environ.setdefault(k, v)
import agent_connection as agentconn  # noqa: E402
import server  # noqa: E402

HIT = {"chunk_id": "e1:0", "entry_id": "e1", "title": "Staking FAQ", "part": 1, "parts": 2, "priority": 2,
       "data_class": "org_faq", "content": "Delegating keeps your ADA in your wallet.", "url": "https://example.org"}


class Coll:
    def __init__(self, docs=None):
        self.docs, self.inserted = docs or [], []

    async def insert_one(self, d):
        self.inserted.append(d)

    def find(self, *a, **k):
        docs = self.docs

        class Cursor:
            async def to_list(self, n):
                return docs
        return Cursor()


class NoDatabase:
    """Any use of the knowledge database fails the test."""
    def acquire(self):
        raise AssertionError("the database was searched")


@pytest.fixture
def v2(monkeypatch):
    monkeypatch.setenv("KB_RETRIEVAL_BACKEND", "v2")
    log = Coll()
    monkeypatch.setattr(server, "db", SimpleNamespace(api_lookup_log=log))
    monkeypatch.setattr(server, "_paradedb_pool", NoDatabase())
    state = {"result": {"ok": True, "hits": [HIT], "knowledge_available": True, "error": "", "http_status": 200,
                        "duration_ms": 12}, "calls": []}

    async def evidence(query, workspace, limit=12, groups=None):
        state["calls"].append((query, workspace, limit))
        return state["result"]
    monkeypatch.setattr(server.agentconn, "evidence", evidence)
    state["log"] = log
    return state


def search(text="does delegating move my ada?", source="discord"):
    return asyncio.run(server.search_knowledge(text, "ws1", source=source))


def test_answers_get_knowledge_from_v2_formatted_as_before(v2):
    out = search()
    assert v2["calls"] == [("does delegating move my ada?", "ws1", server.KB_CONTEXT_PARTS)]
    assert out == "[Staking FAQ — part 1 of 2] [PRIORITY: HIGH]\nDelegating keeps your ADA in your wallet."
    rec = v2["log"].inserted[-1]
    assert rec["kind"] == "knowledge" and rec["status"] == "ok" and rec["source"] == "discord"
    assert rec["evidence"] == {"count": 1, "classes": {"org_faq": 1}}
    assert "Delegating" not in str(rec)            # no knowledge text in the log


def test_v2_unavailable_means_no_knowledge_never_the_database(v2):
    v2["result"] = {"ok": False, "hits": [], "knowledge_available": None, "error": "can't connect", "http_status": None,
                    "duration_ms": 3}
    assert search() == ""
    assert v2["log"].inserted[-1]["status"] == "unavailable"


def test_an_empty_workspace_is_reported_as_no_knowledge_base(v2):
    v2["result"] = {**v2["result"], "hits": [], "knowledge_available": False}
    assert search() == "__NO_KB__"
    v2["result"] = {**v2["result"], "hits": [], "knowledge_available": True}
    assert search() == ""


def test_the_previous_search_is_used_only_when_configured(monkeypatch):
    monkeypatch.delenv("KB_RETRIEVAL_BACKEND", raising=False)
    assert agentconn.retrieval_backend() == "paradedb"
    monkeypatch.setenv("KB_RETRIEVAL_BACKEND", "V2")
    assert agentconn.retrieval_backend() == "v2"


def test_the_previous_search_only_uses_public_knowledge(monkeypatch):
    monkeypatch.delenv("KB_RETRIEVAL_BACKEND", raising=False)
    seen = []

    async def bm25(instance_id, q, source_filter=""):
        seen.append(source_filter)
        return []

    async def vec(query, instance_id, source_filter=""):
        seen.append(source_filter)
        return []

    async def has(instance_id, public_only=False):
        seen.append(public_only)
        return True
    monkeypatch.setattr(server, "_paradedb_bm25_ready", True)
    monkeypatch.setattr(server, "_kb_bm25_rows", bm25)
    monkeypatch.setattr(server, "_kb_vector_search", vec)
    monkeypatch.setattr(server, "_kb_has_active_entries", has)
    assert asyncio.run(server.search_knowledge("staking rewards", "ws1")) == ""
    sql = server._kb_public_sql()
    assert seen == [sql, sql, True]
    assert "s.type IN ('url', 'faq')" in sql and "zendesk" in sql and "[DSC]" in sql


def test_requests_name_the_workspace(monkeypatch):
    monkeypatch.setenv("GRIDSCAN_AGENT_TOKEN", "tok")
    h = agentconn._headers("ws1")
    assert h["X-API-Key"] == "tok" and h["X-Workspace-Id"] == "ws1"
    assert "X-Workspace-Id" not in agentconn._headers()


def test_evidence_client_reads_the_agents_groups(monkeypatch):
    monkeypatch.setenv("GRIDSCAN_AGENT_URL", "http://agent")
    seen = {}

    def handler(request):
        seen["headers"], seen["body"] = dict(request.headers), request.content
        return httpx.Response(200, json={"groups": {"all": [HIT]}, "errors": {}, "knowledge_available": True})
    real = httpx.AsyncClient
    monkeypatch.setattr(agentconn.httpx, "AsyncClient", lambda **k: real(transport=httpx.MockTransport(handler)))
    r = asyncio.run(agentconn.evidence("q", "ws1"))
    assert r["ok"] and r["hits"] == [HIT] and seen["headers"]["x-workspace-id"] == "ws1"


def test_evidence_client_reports_a_rate_limit(monkeypatch):
    monkeypatch.setenv("GRIDSCAN_AGENT_URL", "http://agent")
    real = httpx.AsyncClient
    monkeypatch.setattr(agentconn.httpx, "AsyncClient", lambda **k: real(transport=httpx.MockTransport(
        lambda request: httpx.Response(429, json={"detail": "Rate limit exceeded"}))))
    r = asyncio.run(agentconn.evidence("q", "ws1"))
    assert not r["ok"] and r["http_status"] == 429 and r["hits"] == []


@pytest.mark.parametrize("apis,kind", [(["gridscan"], "blockchain"), (["cardano_kb"], "knowledge"),
                                       (["gridscan", "cardano_kb"], "combined"), ([], "none")])
def test_lookup_kind(apis, kind):
    assert agentconn.lookup_kind(apis) == kind


def test_usage_counts_by_type_api_and_outcome(monkeypatch):
    docs = [{"kind": "knowledge", "status": "ok", "agent_calls": [{"tool": "cardano_kb_searchHybrid", "ok": True}], "duration_ms": 100},
            {"kind": "blockchain", "status": "partial", "agent_calls": [{"tool": "gridscan_tx", "ok": True},
                                                                         {"tool": "gridscan_utxos", "ok": False}], "duration_ms": 300},
            {"kind": "combined", "status": "unavailable", "agent_calls": [], "duration_ms": None}]
    monkeypatch.setattr(server, "db", SimpleNamespace(api_lookup_log=Coll(docs)))
    out = asyncio.run(server.api_lookup_usage(7, "ws1"))
    assert out["total"] == 3 and out["by_kind"]["blockchain"] == {"total": 1, "partial": 1}
    assert out["by_api"] == {"bridgebot_kb": {"calls": 1, "ok": 1, "failed": 0}, "gridscan": {"calls": 2, "ok": 1, "failed": 1}}
    assert out["avg_duration_ms"] == 200
