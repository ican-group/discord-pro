"""Each workspace's own set of APIs for MARS (spec 065, section 3): storage, keys, validation, pushing to
MARS with versions and the 409 resync, and isolation between workspaces. MARS and MongoDB are faked."""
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

REAL = {n: getattr(server, n) for n in ("_mars_version", "_mars_api_names", "_mars_capability_note", "_mars_has_apis")}
WS, WS2 = "ws-a", "ws-b"
SECRET = "sk-weather-secret-WTH1"
ADMIN = {"email": "admin@example.com", "role": "superadmin", "id": "u1"}
DNS = {"api.weather.test": ["93.184.216.34"], "docs.weather.test": ["93.184.216.35"],
       "internal.weather.test": ["10.0.0.5"], "meta.weather.test": ["169.254.169.254"]}


# --- a small in-memory MongoDB ----------------------------------------------------------------------------

def _match(doc, flt):
    for k, v in flt.items():
        if k == "enabled" and v is True and doc.get("enabled", True):
            continue
        if isinstance(v, dict) and "$exists" in v:
            if (k in doc) != v["$exists"]:
                return False
        elif doc.get(k) != v:
            return False
    return True


class Cursor:
    def __init__(self, docs):
        self.docs = docs

    def sort(self, *a, **k):
        return self

    async def to_list(self, n):
        return self.docs[:n]


class Coll:
    def __init__(self):
        self.docs = []

    async def find_one(self, flt, proj=None):
        d = next((d for d in self.docs if _match(d, flt)), None)
        return copy.deepcopy(d) if d else None

    def find(self, flt, proj=None):
        return Cursor([copy.deepcopy(d) for d in self.docs if _match(d, flt)])

    async def insert_one(self, doc):
        self.docs.append(copy.deepcopy(doc))

    async def update_one(self, flt, upd, upsert=False):
        d = next((d for d in self.docs if _match(d, flt)), None)
        if d is None and upsert:
            d = dict(flt)
            self.docs.append(d)
        if d is not None:
            d.update(copy.deepcopy(upd.get("$set", {})))

    async def update_many(self, flt, upd):
        for d in self.docs:
            if _match(d, flt):
                d.update(copy.deepcopy(upd.get("$set", {})))

    async def count_documents(self, flt):
        return sum(1 for d in self.docs if _match(d, flt))

    async def delete_one(self, flt):
        d = next((d for d in self.docs if _match(d, flt)), None)
        if d:
            self.docs.remove(d)

        class R:
            deleted_count = 1 if d else 0
        return R()


class DB:
    def __init__(self):
        self.bot_config, self.workspace_apis, self.bot_instances = Coll(), Coll(), Coll()


class KbConn:
    """bridgebot-kb-api's key table, as _issue_kb_key and _mars_kb_key use it."""

    def __init__(self):
        self.keys = {}

    async def fetchrow(self, sql, key_id, sha, instance_ids, scopes, name, created_by):
        self.keys[key_id] = {"key_id": key_id, "instance_ids": instance_ids, "scopes": scopes, "name": name,
                             "created_by": created_by, "created_at": None, "expires_at": None, "disabled": False,
                             "disabled_at": None}
        return self.keys[key_id]

    async def fetchval(self, sql, key_id):
        k = self.keys.get(key_id)
        return bool(k) and not k["disabled"]


class KbPool:
    def __init__(self):
        self.conn = KbConn()

    def acquire(self):
        pool = self

        class Ctx:
            async def __aenter__(self):
                return pool.conn

            async def __aexit__(self, *a):
                return False
        return Ctx()


class FakeMars:
    """MARS's workspace endpoints: keeps each workspace's set as sent."""

    def __init__(self):
        self.sets, self.pushes, self.chats = {}, [], []
        self.status = {"apis": {"bridgebot_kb": {"name": "Cardano Knowledge Base", "tools": 32},
                                "midnight": {"name": "Midnight Glacier Drop redemption", "tools": 1},
                                "gridscan": {"name": "Gridscan API", "tools": 120}}, "unavailable": {}}

    async def service_status(self, *a, **k):
        return {"ok": True, "data": self.status}

    async def put_workspace_apis(self, ws, payload):
        self.pushes.append((ws, copy.deepcopy(payload)))
        self.sets[ws] = payload
        loaded = {a if isinstance(a, str) else a["id"]: 1 for a in payload["ready_made"]}
        loaded.update({a["id"]: len(a.get("operations") or [1]) for a in payload["apis"]})
        return {"ok": True, "data": {"version": payload["version"], "loaded": loaded, "unavailable": {}}}

    async def get_workspace_apis(self, ws):
        s = self.sets.get(ws)
        if not s:
            return {"ok": False, "http_status": 404, "error": "HTTP 404", "data": None}
        return {"ok": True, "data": {"version": s["version"], "apis": {a["id"]: {"name": a["name"], "tools": 1, "healthy": True}
                                                                       for a in s["apis"]}}}

    async def chat(self, message, session, *a, workspace=None, workspace_apis_version=None, **k):
        self.chats.append({"workspace": workspace, "version": workspace_apis_version, "api_key": k.get("api_key")})
        held = self.sets.get(workspace)
        if not held or held["version"] != workspace_apis_version:
            return {"ok": False, "http_status": 409, "error": "HTTP 409: workspace_apis_outdated", "outdated": True,
                    "tool_calls": []}
        return {"ok": True, "reply": "Rain.", "tool_calls": [], "tokens_used": {}, "duration_ms": 1}


@pytest.fixture
def env(monkeypatch):
    db, mars = DB(), FakeMars()
    for ws in (WS, WS2):
        db.bot_config.docs.append({"instance_id": ws, "mars_apis": ["bridgebot_kb"]})
    monkeypatch.setattr(server, "db", db)
    for name, fn in REAL.items():
        monkeypatch.setattr(server, name, fn)
    monkeypatch.setattr(server.agentconn, "agent_url", lambda: "http://mars")
    for name in ("service_status", "put_workspace_apis", "get_workspace_apis", "chat"):
        monkeypatch.setattr(server.agentconn, name, getattr(mars, name))

    async def resolve(host):
        if host in DNS:
            return DNS[host]
        raise OSError("no such host")
    monkeypatch.setattr(mars_apis, "_resolve", resolve)
    monkeypatch.delenv("MARS_ALLOWED_PRIVATE_HOSTS", raising=False)
    return db, mars


def run(coro):
    return asyncio.run(coro)


def body(**over):
    b = {"api_id": "weather", "name": "Weather", "description": "Forecasts and rain for any city.",
         "base_url": "https://api.weather.test", "openapi_url": "https://docs.weather.test/openapi.json",
         "auth_header": "Authorization", "auth_prefix": "Bearer ", "key": SECRET, "operations": ["getForecast"]}
    b.update(over)
    return server.MarsApiBody(**b)


def create(ws=WS, **over):
    return run(server.create_mars_api(body(**over), instance_id=ws, current_user=ADMIN))


# --- storing ----------------------------------------------------------------------------------------------

def test_an_api_is_stored_with_its_key_encrypted_and_never_returned(env):
    db, mars = env
    out = create()
    stored = db.workspace_apis.docs[0]
    assert SECRET not in str(stored) and mars_apis.decrypt(stored["key_enc"]) == SECRET
    assert out["api"]["key_set"] and out["api"]["key_last4"] == "WTH1" and SECRET not in str(out)
    listed = run(server.list_mars_apis(instance_id=WS, current_user=ADMIN))
    assert SECRET not in str(listed) and "key_enc" not in str(listed)
    # Sent to MARS straight away, with the key decrypted for that call only.
    ws, payload = mars.pushes[-1]
    assert ws == WS and payload["apis"][0]["auth"]["key"] == SECRET
    assert payload["ready_made"] == ["bridgebot_kb"]


def test_editing_without_a_key_keeps_it_and_an_empty_key_removes_it(env):
    db, mars = env
    create()
    run(server.update_mars_api("weather", body(key=None, description="New."), instance_id=WS))
    assert mars_apis.decrypt(db.workspace_apis.docs[0]["key_enc"]) == SECRET
    with pytest.raises(HTTPException):         # a header with no key is fine; a key needs a header
        run(server.update_mars_api("weather", body(key=None, auth_header=""), instance_id=WS))
    run(server.update_mars_api("weather", body(key=""), instance_id=WS))
    assert db.workspace_apis.docs[0]["key_enc"] is None


@pytest.mark.parametrize("over,msg", [
    ({"base_url": "http://api.weather.test"}, "https"),
    ({"base_url": "https://user:pw@api.weather.test"}, "user names"),
    ({"base_url": "https://internal.weather.test"}, "private"),
    ({"base_url": "https://meta.weather.test"}, "private"),
    ({"base_url": "https://127.0.0.1"}, "resolved"),
    ({"openapi_url": "https://nowhere.test/o.json"}, "resolved"),
    ({"api_id": "gridscan"}, "ready-made"),
    ({"api_id": "gridscan_extra"}, "ready-made"),
    ({"api_id": "Weather"}, "lowercase"),
    ({"openapi_url": None, "openapi_document": None}, "OpenAPI"),
    ({"openapi_document": "x"}, "not both"),
    ({"auth_header": "Host"}, "header"),
    ({"auth_header": ""}, "needs a header"),
])
def test_bad_apis_are_refused(env, over, msg):
    with pytest.raises(HTTPException) as e:
        create(**over)
    assert e.value.status_code == 422 and msg in e.value.detail


def test_the_allowlist_lets_an_internal_host_through(env, monkeypatch):
    monkeypatch.setenv("MARS_ALLOWED_PRIVATE_HOSTS", "internal.weather.test")
    assert create(base_url="https://internal.weather.test")["api"]["base_url"] == "https://internal.weather.test"


def test_limits_and_duplicates(env):
    create()
    with pytest.raises(HTTPException) as e:
        create()
    assert e.value.status_code == 409
    for i in range(9):
        create(api_id=f"w{i}")
    with pytest.raises(HTTPException) as e:
        create(api_id="w10")
    assert "at most 10" in e.value.detail
    with pytest.raises(Exception):
        body(operations=[f"op{i}" for i in range(101)])


def test_a_large_uploaded_description_is_refused(env):
    with pytest.raises(HTTPException) as e:
        create(openapi_url=None, openapi_document="x" * (mars_apis.MAX_DOCUMENT + 1))
    assert "2 MB" in e.value.detail


def test_only_admins_change_apis():
    async def check(user):
        return await server.get_mars_admin_access(x_instance_id=WS, current_user=user)
    with pytest.raises(HTTPException) as e:
        run(check({"role": "user", "id": "u2"}))
    assert e.value.status_code == 403 and "administrator" in e.value.detail


# --- the set, versions and isolation -------------------------------------------------------------------------

def test_any_change_gives_a_new_version(env):
    db, _ = env
    v0 = run(server._mars_version(WS))
    create()
    v1 = run(server._mars_version(WS))
    run(server.update_mars_api("weather", body(key="sk-another-key-0002"), instance_id=WS))
    v2 = run(server._mars_version(WS))
    run(server.set_mars_ready_made(server.MarsReadyMadeBody(ids=["bridgebot_kb", "midnight"]), instance_id=WS))
    v3 = run(server._mars_version(WS))
    assert len({v0, v1, v2, v3}) == 4


def test_ready_made_choices_and_a_workspace_gridscan_key(env):
    db, mars = env
    run(server.set_mars_ready_made(server.MarsReadyMadeBody(ids=["gridscan", "midnight"], keys={"gridscan": "gs-key-WORK"}),
                                   instance_id=WS))
    ws, payload = mars.pushes[-1]
    assert payload["ready_made"] == [{"id": "gridscan", "key": "gs-key-WORK"}, "midnight"]
    cfg = db.bot_config.docs[0]
    assert "gs-key-WORK" not in str(cfg) and cfg["mars_api_keys"]["gridscan"]["key_last4"] == "WORK"
    listed = run(server.list_mars_apis(instance_id=WS, current_user=ADMIN))
    gs = next(r for r in listed["ready_made"] if r["id"] == "gridscan")
    assert gs["in_use"] and gs["key_set"] and "gs-key-WORK" not in str(listed)
    with pytest.raises(HTTPException):
        run(server.set_mars_ready_made(server.MarsReadyMadeBody(ids=["nope"]), instance_id=WS))
    with pytest.raises(HTTPException):
        run(server.set_mars_ready_made(server.MarsReadyMadeBody(ids=["midnight"], keys={"midnight": "k"}), instance_id=WS))


def test_a_lookup_sends_the_version_and_resyncs_once_on_409(env):
    db, mars = env
    create()
    mars.sets.clear()                                       # MARS restarted: it holds nothing
    result = run(server._agent_chat(WS, {"api_lookups_enabled": True}, "rain?", "s", "web"))
    assert result["ok"] and result["reply"] == "Rain."
    assert [c["version"] for c in mars.chats] == [run(server._mars_version(WS))] * 2
    assert mars.pushes[-1][0] == WS and result["api_names"] == {"weather": "Weather"}


def test_a_second_409_is_a_failed_lookup_with_a_reason(env, monkeypatch):
    db, mars = env

    async def never_holds(ws, payload):
        return {"ok": True, "data": {"version": "other", "loaded": {}, "unavailable": {}}}
    monkeypatch.setattr(server.agentconn, "put_workspace_apis", never_holds)
    result = run(server._agent_chat(WS, {}, "rain?", "s", "web"))
    assert not result["ok"] and "couldn't load this workspace's APIs" in result["error"]
    assert len(mars.chats) == 2


def test_each_workspace_sends_only_its_own_set(env):
    db, mars = env
    create(WS)
    run(server._mars_push(WS2))
    sets = {ws: p for ws, p in mars.pushes}
    assert [a["id"] for a in sets[WS]["apis"]] == ["weather"] and sets[WS2]["apis"] == []
    listed = run(server.list_mars_apis(instance_id=WS2, current_user=ADMIN))
    assert listed["apis"] == []


def test_a_disabled_api_is_not_sent(env):
    db, mars = env
    create(enabled=False)
    assert mars.pushes[-1][1]["apis"] == []


def test_deleting_an_api_pushes_the_set_without_it(env):
    db, mars = env
    create()
    run(server.delete_mars_api("weather", instance_id=WS))
    assert mars.pushes[-1][1]["apis"] == [] and db.workspace_apis.docs == []


def test_the_capability_note_lists_the_workspace_set(env):
    db, _ = env
    create()
    note = run(server._mars_capability_note(WS, {}))
    assert "Weather: Forecasts and rain for any city." in note and "Knowledge Base" in note and "Gridscan" not in note
    db.bot_config.docs[1]["mars_apis"] = list(mars_apis.BEFORE_SPEC_065)
    assert "Gridscan API endpoints" in run(server._mars_capability_note(WS2, {}))


def test_a_workspace_with_no_apis_makes_no_lookup(env, monkeypatch):
    db, mars = env

    class Integrations:
        async def find_one(self, *a, **k):
            return {"id": "d", "kind": server.agentconn.KIND, "bot_enabled": True}
    db.api_integrations = Integrations()
    reached = []

    async def lookup(*a, **k):
        reached.append(1)
        return {"context": "data", "reply": None, "hint": ""}
    monkeypatch.setattr(server, "_agent_lookup_context", lookup)
    config = {"instance_id": WS2, "api_lookups_enabled": True, "mars_apis": []}
    assert run(server._api_lookup_context(WS2, "rain?", config, "web"))["context"] == "" and reached == []
    create(WS2, enabled=False)                       # a disabled API doesn't count
    assert run(server._api_lookup_context(WS2, "rain?", config, "web"))["context"] == "" and reached == []
    run(server.update_mars_api("weather", body(key=None), instance_id=WS2))
    assert run(server._api_lookup_context(WS2, "rain?", config, "web"))["context"] == "data"
    assert run(server._api_lookup_context(WS, "rain?", {"api_lookups_enabled": True, "mars_apis": ["bridgebot_kb"]}, "web"))["context"] == "data"


def test_a_workspace_using_its_knowledge_base_gets_its_own_read_only_key(env, monkeypatch):
    db, mars = env
    pool = KbPool()
    monkeypatch.setattr(server, "_paradedb_pool", pool)
    db.bot_instances.docs.append({"id": WS, "name": "MIEA"})
    v0 = run(server._mars_version(WS))
    run(server._mars_push(WS))
    (key_id, row), = pool.conn.keys.items()
    assert row["instance_ids"] == [WS] and row["scopes"] == ["kb.read"] and row["name"] == "MIEA (MARS lookups)"
    stored = db.bot_config.docs[0]["mars_api_keys"]["bridgebot_kb"]
    raw = mars_apis.decrypt(stored["key_enc"])
    assert raw.startswith(f"bbkb_{key_id}_") and stored["key_id"] == key_id and raw not in str(db.bot_config.docs[0])
    ws, payload = mars.pushes[-1]
    assert payload["ready_made"] == [{"id": "bridgebot_kb", "key": raw}]
    assert payload["version"] != v0                      # a new key is a new version
    listed = run(server.list_mars_apis(instance_id=WS, current_user=ADMIN))
    kb = next(r for r in listed["ready_made"] if r["id"] == "bridgebot_kb")
    assert kb["workspace_key"] and kb["key_set"] and raw not in str(listed)
    # Pushing again keeps the key; revoking it on the API Keys page gets a new one.
    run(server._mars_push(WS))
    assert len(pool.conn.keys) == 1
    pool.conn.keys[key_id]["disabled"] = True
    run(server._mars_push(WS))
    assert len(pool.conn.keys) == 2 and mars.pushes[-1][1]["ready_made"][0]["key"] != raw


def test_no_knowledge_base_no_key(env, monkeypatch):
    db, mars = env
    pool = KbPool()
    monkeypatch.setattr(server, "_paradedb_pool", pool)
    db.bot_config.docs[1]["mars_apis"] = ["midnight"]
    run(server._mars_push(WS2))
    assert pool.conn.keys == {} and mars.pushes[-1][1]["ready_made"] == ["midnight"]


def test_a_knowledge_base_key_cant_be_typed_in(env):
    with pytest.raises(HTTPException):
        run(server.set_mars_ready_made(server.MarsReadyMadeBody(ids=["bridgebot_kb"], keys={"bridgebot_kb": "k"}),
                                       instance_id=WS))


# --- helpers ---------------------------------------------------------------------------------------------------

def test_new_and_old_workspace_defaults():
    assert mars_apis.NEW_WORKSPACE == ["bridgebot_kb"] and mars_apis.ready_made({}) == ["bridgebot_kb"]   # its own KB only
    assert mars_apis.ready_made({"mars_apis": ["bridgebot_kb"]}) == ["bridgebot_kb"]
    assert mars_apis.suggest_id("My Weather API!") == "my_weather_api" and mars_apis.suggest_id("123") == "api"


def test_a_key_that_cant_be_decrypted_is_sent_as_none():
    assert mars_apis.decrypt("not-a-token") == ""


def test_sources_name_a_workspace_api_by_its_name():
    ac = server.agentconn
    res = {"ok": True, "reply": "r", "api_names": {"weather": "Weather"},
           "tool_calls": [{"tool": "weather_getForecast", "api_id": "weather", "success": True, "status_code": 200}]}
    assert ac.sources(res)["used"] == ["weather"]
    assert ac.source_line(res) == "Source: MARS (Weather)"
    assert ac.lookup_kind(["weather"]) == "api" and ac.lookup_kind(["weather", "gridscan"]) == "combined"
    assert ac.call_summary(res["tool_calls"])[0]["api"] == "weather"
