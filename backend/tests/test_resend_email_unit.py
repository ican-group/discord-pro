"""Unit tests for the super-admin Resend test email. No server, database or network needed:
    cd backend && python -m pytest tests/test_resend_email_unit.py -q
server.py is imported with placeholder settings (it doesn't connect at import time)."""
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
from fastapi import HTTPException  # noqa: E402

ADMIN = {"id": "u1", "email": "admin@example.com", "role": "superadmin"}
run = lambda coro: asyncio.run(coro)


@pytest.fixture
def sent(monkeypatch):
    calls = []
    monkeypatch.setattr(server.resend, "api_key", "re_test")
    monkeypatch.setattr(server.resend.Emails, "send", lambda params: calls.append(params) or {"id": "email_1"})
    return calls


def test_status_reports_key_presence_without_the_key(monkeypatch):
    monkeypatch.setattr(server.resend, "api_key", "")
    assert run(server.email_status(ADMIN)) == {"configured": False, "from": server.FROM_EMAIL}
    monkeypatch.setattr(server.resend, "api_key", "re_secret")
    status = run(server.email_status(ADMIN))
    assert status["configured"] is True and "re_secret" not in str(status)


def test_no_key_is_a_clear_error(monkeypatch):
    monkeypatch.setattr(server.resend, "api_key", "")
    with pytest.raises(HTTPException) as e:
        run(server.send_test_email(server.TestEmailBody(), ADMIN))
    assert e.value.status_code == 400 and "RESEND_API_KEY" in e.value.detail


def test_sends_to_the_admin_by_default(sent):
    out = run(server.send_test_email(server.TestEmailBody(), ADMIN))
    assert out["sent"] and out["to"] == "admin@example.com" and out["id"] == "email_1"
    assert sent[0]["to"] == ["admin@example.com"] and sent[0]["from"] == server.FROM_EMAIL


def test_sends_to_a_given_address(sent):
    out = run(server.send_test_email(server.TestEmailBody(to=" ops@example.com "), ADMIN))
    assert out["to"] == "ops@example.com" and sent[0]["to"] == ["ops@example.com"]


@pytest.mark.parametrize("bad", ["", "not-an-email", "a@b", "two words@example.com"])
def test_invalid_address_is_rejected(sent, bad):
    with pytest.raises(HTTPException) as e:
        run(server.send_test_email(server.TestEmailBody(to=bad), {**ADMIN, "email": ""}))
    assert e.value.status_code == 400 and not sent


def test_resend_error_is_reported(monkeypatch):
    monkeypatch.setattr(server.resend, "api_key", "re_test")

    def fail(params):
        raise RuntimeError("The bridgebot.tech domain is not verified.")
    monkeypatch.setattr(server.resend.Emails, "send", fail)
    with pytest.raises(HTTPException) as e:
        run(server.send_test_email(server.TestEmailBody(), ADMIN))
    assert e.value.status_code == 502 and "domain is not verified" in e.value.detail
