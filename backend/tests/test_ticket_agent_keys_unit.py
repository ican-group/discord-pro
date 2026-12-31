"""The Zendesk ticket agent's own key per workspace and its per-workspace switch (spec 066): issuing, the startup
backfill, replacing a refused key, rotation on the API Keys page, the switch, the database grant and deleting a
workspace's saved runs. MongoDB and ParadeDB are faked; the agent's HTTP calls are replaced."""
import asyncio
import copy
import os
import sys

import pytest
from fastapi import HTTPException

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
for k, v in {"MONGO_URL": "mongodb://127.0.0.1:9/none", "DB_NAME": "none", "JWT_SECRET": "x",
             "ADMIN_EMAIL": "a@example.com", "ADMIN_PASSWORD": "x", "APP_MODE": "api"}.items():
    os.environ.setdefault(k, v)
import mars_apis  # noqa: E402
import server  # noqa: E402
import ticket_agent_connection as ta  # noqa: E402
from test_mars_apis_unit import Coll  # noqa: E402

WS, WS2 = "ws-a", "ws-b"
ADMIN = {"email": "admin@example.com", "role": "superadmin", "id": "u1"}
USER = {"email": "user@example.com", "role": "admin", "id": "u2"}


class DB:
    def __init__(self):
        self.bot_config, self.bot_instances = Coll(), Coll()


class Conn:
    """kb_api_keys and the agent's run table, as the spec 066 code uses them."""

    def __init__(self):
        self.keys, self.runs, self.sql, self.roles, self.runs_table = {}, [], [], set(), True

    async def fetchrow(self, sql, *args):
        if sql.startswith("INSERT INTO kb_api_keys"):
            key_id, sha, instance_ids, scopes, name, created_by = args
            self.keys[key_id] = {"key_id": key_id, "key_sha256": sha, "instance_ids": instance_ids, "scopes": scopes,
                                 "name": name, "created_by": created_by, "created_at": None, "expires_at": None,
                                 "disabled": False, "disabled_at": None}
            return self.keys[key_id]
        if sql.startswith("UPDATE kb_api_keys SET disabled = true, disabled_at = now() WHERE key_id = $1 AND NOT disabled"):
            k = self.keys.get(args[0])
            if not k or k["disabled"]:
                return None
            k["disabled"] = True
            return k
        raise AssertionError(sql)

    async def fetchval(self, sql, *args):
        self.sql.append(sql)
        if "FROM kb_api_keys" in sql:
            k = self.keys.get(args[0])
            return bool(k) and not k["disabled"]
        if "pg_roles" in sql:
            return 1 if args[0] in self.roles else None
        if "to_regclass('ticket_agent.ticket_agent_runs')" in sql:
            return self.runs_table
        raise AssertionError(sql)

    async def execute(self, sql, *args):
        self.sql.append(sql)
        if sql.startswith("UPDATE kb_api_keys SET disabled = true") and "WHERE key_id = $1" in sql:
            self.keys[args[0]]["disabled"] = True
        elif sql.startswith("DELETE FROM ticket_agent.ticket_agent_runs"):
            self.runs = [r for r in self.runs if r["instance_id"] != args[0]]

    def transaction(self):
        class Tx:
            async def __aenter__(self):
                return self

            async def __aexit__(self, *a):
                return False
        return Tx()


class Pool:
    def __init__(self):
        self.conn = Conn()

    def acquire(self):
        pool = self

        class Ctx:
            async def __aenter__(self):
                return pool.conn

            async def __aexit__(self, *a):
                return False
        return Ctx()


@pytest.fixture
def env(monkeypatch):
    db, pool = DB(), Pool()
    for ws, name in ((WS, "MIEA"), (WS2, "MIEA 2")):
        db.bot_instances.docs.append({"id": ws, "name": name})
        db.bot_config.docs.append({"instance_id": ws})
    monkeypatch.setattr(server, "db", db)
    monkeypatch.setattr(server, "_paradedb_pool", pool)
    monkeypatch.setenv("TICKET_AGENT_URL", "http://agent")
    return db, pool


def run(coro):
    return asyncio.run(coro)


def stored(db, ws):
    return next(d for d in db.bot_config.docs if d["instance_id"] == ws).get(ta.KEY_FIELD)


def test_each_workspace_gets_its_own_key_kept_encrypted(env):
    db, pool = env
    raw_a, raw_b = run(server._ticket_agent_key(WS)), run(server._ticket_agent_key(WS2))
    assert raw_a and raw_b and raw_a != raw_b
    for ws, raw in ((WS, raw_a), (WS2, raw_b)):
        held = stored(db, ws)
        row = pool.conn.keys[held["key_id"]]
        assert row["instance_ids"] == [ws] and row["scopes"] == ["ticket.analyze"]
        assert raw.startswith(f"bbkb_{held['key_id']}_") and mars_apis.decrypt(held["key_enc"]) == raw
        assert raw not in str(db.bot_config.docs)          # only the encrypted form is stored
    assert pool.conn.keys[stored(db, WS)["key_id"]]["name"] == "MIEA (Zendesk agent)"
    # Asking again keeps the same key.
    assert run(server._ticket_agent_key(WS)) == raw_a and len(pool.conn.keys) == 2


def test_a_revoked_key_is_replaced_when_checked_or_refused(env):
    db, pool = env
    first = run(server._ticket_agent_key(WS))
    pool.conn.keys[stored(db, WS)["key_id"]]["disabled"] = True     # revoked on the API Keys page
    assert run(server._ticket_agent_key(WS, check=False)) == first    # not looked up on every analysis
    second = run(server._ticket_agent_key(WS))                         # looked up: replaced
    assert second != first and len(pool.conn.keys) == 2
    old_id = stored(db, WS)["key_id"]
    third = run(server._ticket_agent_key(WS, replace=True))            # the agent refused it
    assert third not in (first, second) and pool.conn.keys[old_id]["disabled"]


def test_no_database_no_key(env, monkeypatch):
    monkeypatch.setattr(server, "_paradedb_pool", None)
    assert run(server._ticket_agent_key(WS)) == ""


def test_backfill_gives_every_workspace_a_key_and_keeps_a_switch_that_was_turned_off(env):
    db, pool = env
    db.bot_config.docs[1][ta.ENABLED_FIELD] = False
    run(server._ticket_agent_keys_backfill())
    assert stored(db, WS) and stored(db, WS2) and len(pool.conn.keys) == 2
    assert db.bot_config.docs[0][ta.ENABLED_FIELD] is True and db.bot_config.docs[1][ta.ENABLED_FIELD] is False
    run(server._ticket_agent_keys_backfill())
    assert len(pool.conn.keys) == 2                                    # no new keys on the next start


def test_a_refused_key_is_replaced_once_and_the_analysis_retried(env, monkeypatch):
    db, pool = env
    sent = []

    async def analyze(payload, client=None, key=""):
        sent.append(key)
        if len(sent) == 1:
            raise ta.TicketAgentKeyRejected("rejected")
        return {"run_id": "r1", "summary": "s", "solution": {}, "model": "m"}

    async def nothing(*a, **k):
        return []
    monkeypatch.setattr(ta, "analyze", analyze)
    monkeypatch.setattr(server, "_ticket_agent_cache", ta.AnalysisCache())
    monkeypatch.setattr(server, "_zendesk_linked_source_ids", nothing)
    monkeypatch.setattr(server, "_zendesk_own_entry_ids", nothing)
    monkeypatch.setattr(server, "_log_llm_usage", lambda *a, **k: asyncio.sleep(0))

    async def revision(_):
        return 0
    monkeypatch.setattr(server, "_kb_revision", revision)
    db.zendesk_spam = Coll()
    first = run(server._ticket_agent_key(WS))
    result = run(server._ticket_agent_analysis(WS, {"id": 7, "subject": "s"}, [], {"instance_id": WS}))
    assert result["summary"] == "s" and sent[0] == first and sent[1] not in ("", first) and len(sent) == 2


def test_the_agent_gets_the_workspace_key_and_falls_back_to_the_operator_key(monkeypatch):
    monkeypatch.setenv("TICKET_AGENT_ACCESS_KEY", "o" * 40)
    assert ta._headers("bbkb_w1_secret") == {"X-Access-Key": "bbkb_w1_secret"}
    assert ta._headers("") == {"X-Access-Key": "o" * 40}
    monkeypatch.delenv("TICKET_AGENT_ACCESS_KEY")
    assert ta._headers("") == {}


def test_only_a_superadmin_turns_the_agent_on_or_off(env, monkeypatch):
    db, pool = env

    async def access(instance_id, user):
        return instance_id
    monkeypatch.setattr(server, "_verify_instance_access", access)
    with pytest.raises(HTTPException) as e:
        run(server.zendesk_agent_switch(server.ZendeskAgentSwitch(enabled=False), x_instance_id=WS, current_user=USER))
    assert e.value.status_code == 403
    run(server.zendesk_agent_switch(server.ZendeskAgentSwitch(enabled=False), x_instance_id=WS, current_user=ADMIN))
    config = db.bot_config.docs[0]
    assert config[ta.ENABLED_FIELD] is False and not ta.uses_agent(config)
    assert ta.uses_agent(db.bot_config.docs[1])                        # the other workspace is unaffected


def test_bot_config_never_returns_stored_keys(env, monkeypatch):
    db, pool = env
    run(server._ticket_agent_key(WS))
    db.bot_config.docs[0]["mars_api_keys"] = {"bridgebot_kb": {"key_enc": "x", "key_id": "w1"}}
    config = run(server.get_bot_config(instance_id=WS))
    assert ta.KEY_FIELD not in config and "mars_api_keys" not in config and config[ta.ENABLED_FIELD] is True


def test_rotating_an_agent_key_keeps_the_new_one_for_bridgebot(env):
    db, pool = env
    first = run(server._ticket_agent_key(WS))
    old_id = stored(db, WS)["key_id"]
    out = run(server.rotate_kb_key(old_id, current_user=ADMIN))
    assert "key" not in out and out["key_id"] != old_id                # never shown
    assert stored(db, WS)["key_id"] == out["key_id"] and run(server._ticket_agent_key(WS)) not in ("", first)


def test_rotating_another_key_still_shows_it_once(env):
    db, pool = env

    async def issue():
        async with pool.acquire() as conn:
            return await server._issue_kb_key(conn, WS, "agent", ["kb.read"], "a@example.com")
    k = run(issue())
    out = run(server.rotate_kb_key(k["key_id"], current_user=ADMIN))
    assert out["key"].startswith("bbkb_") and stored(db, WS) is None


def test_the_agent_role_gets_select_only_when_it_exists(env):
    db, pool = env
    run(server._grant_ticket_agent_role(pool.conn))
    assert not any(s.startswith("GRANT") for s in pool.conn.sql)
    pool.conn.roles.add("bridgebot_ticket_agent")
    run(server._grant_ticket_agent_role(pool.conn))
    assert pool.conn.sql[-1] == ('GRANT SELECT ON knowledge_sources_index, knowledge_chunks, kb_api_keys '
                                 'TO "bridgebot_ticket_agent"')


def test_a_bad_role_name_or_failed_grant_doesnt_stop_bridgebot(env, monkeypatch):
    db, pool = env
    monkeypatch.setattr(server, "TICKET_AGENT_DB_ROLE", 'x"; DROP TABLE y; --')
    run(server._grant_ticket_agent_role(pool.conn))
    assert not any("DROP" in s for s in pool.conn.sql)
    monkeypatch.setattr(server, "TICKET_AGENT_DB_ROLE", "bridgebot_ticket_agent")
    pool.conn.roles.add("bridgebot_ticket_agent")

    async def fail(sql, *a):
        raise RuntimeError("must be owner")
    pool.conn.execute = fail
    run(server._grant_ticket_agent_role(pool.conn))                    # logged, not raised


def test_deleting_a_workspace_deletes_its_saved_runs_only(env):
    db, pool = env
    pool.conn.runs = [{"instance_id": WS}, {"instance_id": WS2}]
    run(server._delete_ticket_agent_runs(pool.conn, WS))
    assert pool.conn.runs == [{"instance_id": WS2}]
    pool.conn.runs_table = False                                       # the agent never ran: nothing to delete
    run(server._delete_ticket_agent_runs(pool.conn, WS2))
    assert pool.conn.runs == [{"instance_id": WS2}]
