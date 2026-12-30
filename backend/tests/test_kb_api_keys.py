"""Spec 063: a bridgebot-kb-api key for each workspace, issued by BridgeBot.

Live test: needs a running BridgeBot (BACKEND_URL) and, for the checks against bridgebot-kb-api itself, a running
bridgebot-kb-api (KB_API_URL) that can read the kb_api_keys table. Without KB_API_URL those checks are skipped.
Creates two temporary workspaces and deletes them at the end.
"""
import os
import time
import uuid

import pytest
import requests

BASE_URL = os.environ.get("BACKEND_URL", "").rstrip("/")
KB_API_URL = os.environ.get("KB_API_URL", "").rstrip("/")
ADMIN_EMAIL = os.environ.get("ADMIN_EMAIL", "you@example.com")
ADMIN_PASSWORD = os.environ.get("ADMIN_PASSWORD", "change-me")
needs_kb_api = pytest.mark.skipif(not KB_API_URL, reason="KB_API_URL not set")
TAG = uuid.uuid4().hex[:6].upper()


@pytest.fixture(scope="module")
def admin():
    r = requests.post(f"{BASE_URL}/api/auth/login", json={"email_or_username": ADMIN_EMAIL, "password": ADMIN_PASSWORD})
    assert r.status_code == 200
    s = requests.Session()
    s.headers.update({"Authorization": f"Bearer {r.json()['token']}"})
    return s


@pytest.fixture(scope="module")
def workspaces(admin):
    """Two workspaces, each with one FAQ holding its own code word."""
    made = []
    try:
        for label in ("A", "B"):
            r = admin.post(f"{BASE_URL}/api/admin/instances", json={"name": f"ZZ spec063 {label} {TAG}", "description": "temporary test"})
            assert r.status_code == 200, r.text
            ws = r.json()
            made.append(ws)
            word = f"CODEWORD{label}{TAG}"
            r = admin.post(f"{BASE_URL}/api/knowledge/sources/faq", headers={"X-Instance-ID": ws["id"]},
                           json={"title": f"What is the code word {word}?", "content": f"The code word is {word}.", "type": "faq"})
            assert r.status_code == 200, r.text
            ws["word"] = word
        time.sleep(2)  # parts and embeddings are written after the response
        yield made
    finally:
        for ws in made:
            admin.delete(f"{BASE_URL}/api/admin/instances/{ws['id']}")


def kb(key, path, method="get", **kw):
    return requests.request(method, f"{KB_API_URL}{path}", headers={"X-API-Key": key}, timeout=30, **kw)


def search_words(key, query, **body):
    r = kb(key, "/v1/search", "post", json={"query": query, **body})
    return r.status_code, {w for h in (r.json().get("data") or []) for w in h["content"].split() if "CODEWORD" in w}


class TestIssue:
    def test_new_workspace_gets_a_key_once(self, workspaces):
        for ws in workspaces:
            k = ws["kb_api_key"]
            assert k and k["key"].startswith(f"bbkb_{k['key_id']}_")
            assert k["instance_id"] == ws["id"] and k["scopes"] == ["kb.read", "kb.internal"] and not k["disabled"]

    def test_list_never_shows_the_key_or_hash(self, admin, workspaces):
        ws = workspaces[0]
        r = admin.get(f"{BASE_URL}/api/admin/instances/{ws['id']}/kb-keys")
        assert r.status_code == 200
        rows = r.json()
        assert [x["key_id"] for x in rows] == [ws["kb_api_key"]["key_id"]]
        text = r.text
        assert ws["kb_api_key"]["key"] not in text and "key_sha256" not in text and '"key"' not in text

    def test_scopes_are_checked(self, admin, workspaces):
        url = f"{BASE_URL}/api/admin/instances/{workspaces[0]['id']}/kb-keys"
        assert admin.post(url, json={"name": "x", "scopes": ["kb.read", "kb.admin"]}).status_code == 422
        assert admin.post(url, json={"name": "x", "scopes": ["kb.internal"]}).status_code == 422
        assert admin.post(f"{BASE_URL}/api/admin/instances/{uuid.uuid4()}/kb-keys", json={"name": "x"}).status_code == 404

    def test_admin_only(self, workspaces):
        ws = workspaces[0]
        assert requests.get(f"{BASE_URL}/api/admin/instances/{ws['id']}/kb-keys").status_code in (401, 403)
        assert requests.post(f"{BASE_URL}/api/admin/instances/{ws['id']}/kb-keys", json={"name": "x"}).status_code in (401, 403)
        assert requests.delete(f"{BASE_URL}/api/admin/kb-keys/{ws['kb_api_key']['key_id']}").status_code in (401, 403)


@needs_kb_api
class TestSeparation:
    def test_each_key_sees_only_its_workspace(self, workspaces):
        a, b = workspaces
        for ws, other in ((a, b), (b, a)):
            status, words = search_words(ws["kb_api_key"]["key"], "code word")
            assert status == 200 and words and all(ws["word"] in w for w in words)
            r = kb(ws["kb_api_key"]["key"], "/v1/entries", params={"instance_id": other["id"]})
            assert r.status_code == 403

    def test_stats_count_only_its_workspace(self, workspaces):
        r = kb(workspaces[0]["kb_api_key"]["key"], "/v1/stats")
        assert r.status_code == 200 and r.json()["data"]["totals"]["entries"] == 1


@needs_kb_api
class TestLifecycle:
    def test_create_rotate_revoke_apply_at_once(self, admin, workspaces):
        ws = workspaces[0]
        r = admin.post(f"{BASE_URL}/api/admin/instances/{ws['id']}/kb-keys", json={"name": "Agent X"})
        assert r.status_code == 200
        first = r.json()
        assert kb(first["key"], "/v1/stats").status_code == 200

        r = admin.post(f"{BASE_URL}/api/admin/kb-keys/{first['key_id']}/rotate")
        assert r.status_code == 200
        second = r.json()
        assert second["name"] == "Agent X" and second["instance_id"] == ws["id"] and second["key"] != first["key"]
        assert kb(first["key"], "/v1/stats").status_code == 401
        assert kb(second["key"], "/v1/stats").status_code == 200
        assert admin.post(f"{BASE_URL}/api/admin/kb-keys/{first['key_id']}/rotate").status_code == 404

        assert admin.delete(f"{BASE_URL}/api/admin/kb-keys/{second['key_id']}").status_code == 200
        assert kb(second["key"], "/v1/stats").status_code == 401
        assert admin.delete(f"{BASE_URL}/api/admin/kb-keys/nosuchkey").status_code == 404

    def test_deleting_a_workspace_disables_its_keys(self, admin):
        r = admin.post(f"{BASE_URL}/api/admin/instances", json={"name": f"ZZ spec063 C {TAG}"})
        ws = r.json()
        key = ws["kb_api_key"]["key"]
        chat = admin.post(f"{BASE_URL}/api/admin/api-keys", json={"name": "chat", "instance_id": ws["id"]}).json()
        assert kb(key, "/v1/stats").status_code == 200
        assert admin.delete(f"{BASE_URL}/api/admin/instances/{ws['id']}").status_code == 200
        assert kb(key, "/v1/stats").status_code == 401
        chat_row = next(k for k in admin.get(f"{BASE_URL}/api/admin/api-keys").json() if k["id"] == chat["id"])
        assert chat_row["is_active"] is False
