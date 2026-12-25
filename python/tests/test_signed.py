from __future__ import annotations

import asyncio
import base64
import json
from collections.abc import AsyncIterator

import httpx
import pytest
from conftest import Person

from okayed import Answer, Okayed, OkayedError
from okayed.signed import AgentKey, async_request_with_grant, grant_headers, request_with_grant

STAGING = "site:example.com/staging"


class Agent:
    """An agent with a key, allowed to deploy."""

    def __init__(self, person: Person) -> None:
        person.allow("site.deploy")
        self.key = AgentKey()
        self.okayed = Okayed(person.api, person.user, person.token)
        self.okayed.use_key(self.key.public)
        self.url = f"{person.other_api}/deploy/example.com/staging"
        self.headers = {"x-user": person.user, "authorization": "Bearer the-api's-own"}

    def ask(self) -> Answer:
        return self.okayed.ask("site.deploy", STAGING, timeout=10)


@pytest.fixture
def agent(person: Person) -> Agent:
    return Agent(person)


def test_an_api_accepts_a_signed_request(agent: Agent) -> None:
    a = agent.ask()
    assert a.grant and a.grant.key == agent.key.public
    # A body, and a query with characters that HTTP libraries write differently.
    url = agent.url + '?note=it\'s a \\ "test" é&x=%2F'
    r = request_with_grant(a, agent.key, "post", url, json={"to": "ada"}, headers=agent.headers)
    out = r.json()
    assert r.status_code == 200, out
    assert out["receipt"]["kind"] == 4843
    assert out["seen"] == {
        "body": '{"to":"ada"}',
        "note": 'it\'s a \\ "test" é',
        "authorization": "Bearer the-api's-own",
    }
    # Its one use is gone, and okayed says so.
    again = request_with_grant(a, agent.key, "POST", url, headers=agent.headers)
    assert again.status_code == 403 and again.json()["code"] == "refused"


def test_async_with_a_streamed_body(agent: Agent) -> None:
    async def main() -> httpx.Response:
        async def body() -> AsyncIterator[bytes]:
            yield b"one "
            yield b"two"

        async with httpx.AsyncClient(headers=agent.headers) as http:
            return await async_request_with_grant(agent.ask(), agent.key, "PUT", agent.url, http=http, content=body())

    r = asyncio.run(main())
    assert r.status_code == 200 and r.json()["seen"]["body"] == "one two"


def test_the_signature_covers_the_request(agent: Agent) -> None:
    a = agent.ask()
    h = {**agent.headers, **grant_headers(a, agent.key, "POST", agent.url, b"one")}
    for method, url, body in [
        ("PUT", agent.url, b"one"),
        ("POST", agent.url + "?x=1", b"one"),
        ("POST", agent.url, b"two"),
    ]:
        r = httpx.request(method, url, content=body, headers=h)
        assert r.status_code == 403 and "for another" in r.json()["reason"]
    assert httpx.post(agent.url, content=b"one", headers=h).status_code == 200


def test_another_target_is_refused(agent: Agent) -> None:
    r = request_with_grant(
        agent.ask(), agent.key, "POST", agent.url.replace("staging", "production"), headers=agent.headers
    )
    assert r.status_code == 403


def test_a_redirect_raises(agent: Agent, person: Person) -> None:
    with httpx.Client(follow_redirects=True) as http, pytest.raises(OkayedError, match="redirected"):
        request_with_grant(agent.ask(), agent.key, "POST", f"{person.other_api}/moved", http=http)


def test_only_with_the_key_it_is_tied_to(agent: Agent) -> None:
    with pytest.raises(ValueError, match="use_key"):
        grant_headers(agent.ask(), AgentKey(), "GET", agent.url)
    agent.okayed.use_key(agent.key.public)
    with pytest.raises(OkayedError, match="already has a key"):
        agent.okayed.use_key(AgentKey().public)


def test_keys() -> None:
    # BIP-340's first test vector.
    key = AgentKey(bytes(31) + b"\x03")
    assert key.public == "f9308a019258c31049344f85f89d5229b531c845836f99b08601f113bce036f9"
    assert "secret" not in repr(key)
    assert AgentKey().secret != AgentKey().secret
    for bad in (b"", bytes(32), b"\x01" * 31):
        with pytest.raises(ValueError):
            AgentKey(bad)


@pytest.mark.parametrize(
    ("url", "signed"),
    [
        ("https://API.example.com", "https://api.example.com/"),
        ("https://api.example.com:443/a#frag", "https://api.example.com/a"),
        ("http://localhost:8080/a?", "http://localhost:8080/a?"),
        ("https://bücher.example/a b?q='", "https://xn--bcher-kva.example/a%20b?q=%27"),
        ("http://[0:0:0:0:0:0:0:1]:9/", "http://[::1]:9/"),
    ],
)
def test_the_signed_url_is_the_one_a_server_sees(agent: Agent, url: str, signed: str) -> None:
    proof = grant_headers(agent.ask(), agent.key, "GET", url)["okayed-proof"]
    assert ["u", signed] in json.loads(base64.urlsafe_b64decode(proof + "=="))["tags"]


@pytest.mark.parametrize("url", ["/relative", "ftp://example.com/", "https://ada:pw@example.com/"])
def test_other_urls_are_refused(agent: Agent, url: str) -> None:
    with pytest.raises(ValueError):
        grant_headers(agent.ask(), agent.key, "GET", url)
