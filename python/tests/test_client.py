from __future__ import annotations

import asyncio
import threading

import httpx
import pytest
from conftest import Person

from okayed import Answer, AsyncOkayed, Okayed, OkayedError, pr_resource

SHA = "3F9A1C2E4B5D6F708192A3B4C5D6E7F801234567"
STAGING = "site:example.com/staging"


@pytest.fixture
def okayed(person: Person) -> Okayed:
    return Okayed(person.api + "/", person.user, person.token)


def test_a_rule_answers_at_once(person: Person, okayed: Okayed) -> None:
    person.allow("site.deploy")
    a = okayed.ask("site.deploy", STAGING, "New pricing page", timeout=10)
    assert a and a.grant and a.event
    assert (a.grant.act, a.grant.res, a.grant.aud, a.grant.uses, a.grant.key) == (
        "site.deploy",
        [STAGING],
        "agent:python",
        1,
        None,
    )


def test_waits_for_the_person(person: Person, okayed: Okayed) -> None:
    first = okayed.request("github.pr.merge", pr_resource("acme", "web", 182, SHA), "CI is green")
    assert first.status == "pending" and not first
    assert okayed.wait_for(first.request, timeout=0).status == "pending"

    def approve() -> None:
        card = person.call("POST", "/chat", {"text": "I approve merging #182"})
        person.call("POST", f"/cards/{card['id']}/confirm")

    timer = threading.Timer(0.5, approve)
    timer.start()
    a = okayed.wait_for(first.request, timeout=15)
    timer.join()
    assert a.status == "granted"

    done = okayed.merge(a, "acme", "web", 182, SHA)
    assert done["sha"] == SHA.lower() and done["left"] == 0
    with pytest.raises(OkayedError, match="use") as e:
        okayed.merge(a, "acme", "web", 182, SHA)
    assert e.value.status == 403


def test_no_is_an_answer(person: Person, okayed: Okayed) -> None:
    person.call("PUT", "/policy", {"rules": [{"id": "no", "effect": "deny", "act": "site.deploy"}]})
    a = okayed.ask("site.deploy", STAGING)
    assert a.status == "denied" and a.reason and not a
    with pytest.raises(ValueError, match="denied"):
        okayed.deploy(a, "example.com", "staging")


def test_the_same_ref_is_the_same_request(person: Person, okayed: Okayed) -> None:
    person.allow("site.deploy")
    a = okayed.ask("site.deploy", STAGING, ref="call_1", timeout=10)
    again = okayed.ask("site.deploy", STAGING, ref="call_1", timeout=10)
    assert a and again == a


def test_errors(person: Person, okayed: Okayed) -> None:
    with pytest.raises(OkayedError, match="unknown action") as e:
        okayed.ask("nope", STAGING)
    assert e.value.status == 400
    with pytest.raises(OkayedError) as e:
        Okayed(person.api, person.user, "agt_wrong").ask("site.deploy", STAGING)
    assert e.value.status == 401


def test_a_wrong_address_says_so() -> None:
    page = httpx.Client(transport=httpx.MockTransport(lambda _: httpx.Response(200, html="<p>hello</p>")))
    with pytest.raises(OkayedError, match="check the address"):
        Okayed("https://example.com", "u", "t", http=page).request("site.deploy", STAGING)


def test_the_token_never_follows_a_redirect() -> None:
    seen: list[str] = []

    def elsewhere(r: httpx.Request) -> httpx.Response:
        seen.append(r.url.host)
        return httpx.Response(302, headers={"location": "https://evil.example/"})

    http = httpx.Client(transport=httpx.MockTransport(elsewhere), follow_redirects=True)
    with pytest.raises(OkayedError):
        Okayed("https://okayed.example", "u", "t", http=http).request("site.deploy", STAGING)
    assert seen == ["okayed.example"]


def test_settings_from_the_environment(person: Person, monkeypatch: pytest.MonkeyPatch) -> None:
    for name in ("OKAYED_API", "OKAYED_USER", "OKAYED_TOKEN"):
        monkeypatch.delenv(name, raising=False)
    with pytest.raises(ValueError, match="OKAYED_API"):
        Okayed()
    monkeypatch.setenv("OKAYED_API", person.api)
    monkeypatch.setenv("OKAYED_USER", person.user)
    monkeypatch.setenv("OKAYED_TOKEN", person.token)
    with Okayed() as okayed:
        assert okayed.request("site.deploy", STAGING).status == "pending"


def test_async(person: Person) -> None:
    async def main() -> tuple[Answer, Answer, dict[str, object]]:
        async with AsyncOkayed(person.api, person.user, person.token) as okayed:
            waiting = await okayed.ask("site.deploy", STAGING, timeout=0)
            person.allow("github.pr.merge")
            a = await okayed.ask("github.pr.merge", pr_resource("acme", "web", 1, SHA), timeout=10)
            return waiting, a, await okayed.merge(a, "acme", "web", 1, SHA, method="squash")

    waiting, a, merged = asyncio.run(main())
    assert waiting.status == "pending" and a and merged["merged"] is True


def test_both_clients_match() -> None:
    def methods(c: type) -> set[str]:
        return {m for m in vars(c) if not m.startswith("_")} - {"close", "aclose"}

    assert methods(Okayed) == methods(AsyncOkayed)
