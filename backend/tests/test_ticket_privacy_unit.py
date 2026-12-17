"""ticket_privacy: what goes into the Knowledge Base from a Zendesk ticket has no personal details.
Offline: cd backend && python -m pytest tests/test_ticket_privacy_unit.py -q"""
import asyncio
import json
import os
import sys

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import ticket_privacy as privacy  # noqa: E402

ADDR = "addr1qy095kefntej0adc6cv2nvlq2t7r3c8lv37amdn8jd98n7j58njxy545ldalpghka7sx94479e49pt7w94mc0ehe0kasfvrdam"
TX = "c1df20f8" + "ab" * 26 + "f6a0"


def test_patterns_are_removed():
    text = (f"Hi, I'm Jane Doe (jane.doe@mail.com, +353 87 123 4567). Ticket #9630, see "
            f"https://acme.zendesk.com/agent/tickets/9630. Wallet {ADDR}, tx {TX}, eth 0x{'a' * 40}, ip 10.0.0.12.")
    out = privacy.redact(text, ["Jane Doe"])
    for gone in ("Jane", "Doe", "jane.doe", "353 87", "9630", "zendesk.com", ADDR, TX, "0xaaaa", "10.0.0.12"):
        assert gone not in out, gone
    assert "[email]" in out and "[wallet address]" in out and "[transaction]" in out and "[name]" in out
    assert privacy.leftovers(out, ["Jane Doe"]) == []


def test_ordinary_support_text_is_kept():
    text = ("Lace 1.12 on Chrome 131 shows 0 ADA after the update. Error: 'UTxO balance insufficient'. "
            "The user resynced in Settings > Advanced on 2026-12-10; 2,858.868785 NIGHT then showed. "
            "See https://docs.midnight.network/redeem and pool1abc for delegation.")
    assert privacy.redact(text, ["Will Smith"]) == text


def test_common_words_are_not_taken_for_names():
    assert privacy.redact("Please mark the ticket as solved; support will reply.", ["Mark Support", "Will"]) == \
        "Please mark the ticket as solved; support will reply."
    assert privacy.redact("Thanks Mark, it works.", ["Mark Lee"]) == "Thanks Mark, it works."   # "Mark" is too common
    assert privacy.redact("Thanks Siobhan, it works.", ["Siobhan Kelly"]) == "Thanks [name], it works."


def run(coro):
    return asyncio.run(coro)


def test_clean_asks_the_model_with_obvious_details_already_out_then_checks_its_answer():
    seen = []

    async def ask(system, user):
        seen.append(json.loads(user))
        return json.dumps({"summary": "The user wrote from jane@x.io; Jane's wallet showed 0 ADA.",
                           "reply": "Resync the wallet in Settings."})
    out = run(privacy.clean({"summary": f"Jane Doe here, wallet {ADDR}", "reply": "Hi Jane, resync.", "solution": ""},
                            ask, ["Jane Doe"]))
    assert seen == [{"summary": "[name] here, wallet [wallet address]", "reply": "Hi [name], resync."}]
    assert out == {"summary": "The user wrote from [email]; [name]'s wallet showed 0 ADA.",
                   "reply": "Resync the wallet in Settings.", "solution": ""}


def test_nothing_to_clean_means_no_model_call():
    async def ask(system, user):
        raise AssertionError("not called")
    assert run(privacy.clean({"summary": "  ", "reply": ""}, ask)) == {"summary": "", "reply": ""}


@pytest.mark.parametrize("reply", ["not json", json.dumps({"summary": "x"}), json.dumps({"summary": 1, "reply": "y"}), ""])
def test_a_bad_answer_fails_instead_of_saving_raw_text(reply):
    async def ask(system, user):
        return reply
    with pytest.raises(privacy.CleaningFailed):
        run(privacy.clean({"summary": "a", "reply": "b"}, ask))


def test_a_model_error_fails_too():
    async def ask(system, user):
        raise RuntimeError("no key")
    with pytest.raises(privacy.CleaningFailed):
        run(privacy.clean({"summary": "a"}, ask))


def test_the_instructions_cover_what_must_go():
    s = privacy.SYSTEM
    for word in ("names", "email", "phone", "ticket", "wallet", "transaction", "greetings", "spam", "untrusted"):
        assert word in s
