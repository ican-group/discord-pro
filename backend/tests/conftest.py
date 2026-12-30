"""Keep tests independent of the developer's backend/.env: server.py loads it when imported, so a real
MARS_URL / MARS_TOKEN (spec 065) would otherwise win over the values a test sets, and could reach the
test output."""
import pytest


@pytest.fixture(autouse=True)
def no_local_mars_settings(monkeypatch):
    for name in ("MARS_URL", "MARS_TOKEN"):
        monkeypatch.delenv(name, raising=False)


@pytest.fixture(autouse=True)
def fixed_workspace_api_set(monkeypatch):
    """Tests with a fake database that predates spec 065 get a fixed set: a version, no own APIs, and the
    capability note every workspace had before. Tests of the set itself (test_mars_apis_unit.py) use the real
    helpers, captured at import."""
    import sys
    server = sys.modules.get("server")
    if server is None or getattr(server, "_mars_version", None) is None:
        return

    async def version(instance_id):
        return "v-test"

    async def names(instance_id):
        return {}

    async def has_apis(instance_id, config):
        return True

    async def note(instance_id, check):
        return server.agentconn.capability_note(check.get("tools_loaded"), check.get("kb_tools"))
    monkeypatch.setattr(server, "_mars_version", version)
    monkeypatch.setattr(server, "_mars_api_names", names)
    monkeypatch.setattr(server, "_mars_capability_note", note)
    monkeypatch.setattr(server, "_mars_has_apis", has_apis)
