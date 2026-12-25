from __future__ import annotations

import math
import os
import time
from collections.abc import Sequence
from types import TracebackType
from typing import Any
from urllib.parse import quote

import httpx

from ._types import Answer, Event, OkayedError, event_of, read_grant

MAX_WAIT = 20
"""The longest okayed holds one status call open, in seconds."""

TIMEOUT = 30.0
"""For each call: longer than MAX_WAIT, and long enough for okayed's tools to finish."""


class _Base:
    """What the two clients share: everything but the sending."""

    def __init__(self, api: str | None, user: str | None, token: str | None) -> None:
        api = api or os.environ.get("OKAYED_API")
        user = user or os.environ.get("OKAYED_USER")
        self._token = token or os.environ.get("OKAYED_TOKEN")
        if not (api and user and self._token):
            raise ValueError("pass api, user and token, or set OKAYED_API, OKAYED_USER and OKAYED_TOKEN")
        self._url = f"{api.rstrip('/')}/api/u/{quote(user, safe='')}"

    def _build(self, http: httpx.Client | httpx.AsyncClient, method: str, path: str, body: object) -> httpx.Request:
        headers = {"authorization": f"Bearer {self._token}"}
        return http.build_request(method, self._url + path, json=body, headers=headers, timeout=TIMEOUT)


def _read(r: httpx.Response) -> dict[str, Any]:
    try:
        body = r.json()
    except ValueError:
        body = None
    if r.is_success and isinstance(body, dict):
        return body
    error = body.get("error") if isinstance(body, dict) else None
    if error is None:
        error = f"HTTP {r.status_code}" + (", but not from okayed's API: check the address" if r.is_success else "")
    raise OkayedError(r.status_code, str(error))


def _ask_body(act: str, res: str | Sequence[str], why: str, ttl: int | None, ref: str | None) -> dict[str, Any]:
    body: dict[str, Any] = {"act": act, "res": [res] if isinstance(res, str) else list(res), "why": why}
    if ttl is not None:
        body["ttl"] = ttl
    if ref is not None:
        body["ref"] = ref
    return body


def _status_path(request: str, wait: float) -> str:
    return f"/requests/{quote(request, safe='')}?wait={math.ceil(min(MAX_WAIT, max(0, wait)))}"


def _answer(request: str, st: dict[str, Any]) -> Answer:
    event = st.get("grant")
    return Answer(
        request=request,
        # "approving": a rule allowed it, and the grant is being signed.
        status="pending" if st["status"] == "approving" else st["status"],
        reason=st.get("reason"),
        event=event,
        grant=read_grant(event) if event else None,
    )


def _settled(first: Answer) -> bool:
    """Whether filing a request already gave the whole answer. One that was granted before still needs its grant."""
    return first.status in ("denied", "expired")


def _merge_input(owner: str, repo: str, number: int, sha: str, method: str | None) -> dict[str, Any]:
    pr: dict[str, Any] = {"owner": owner, "repo": repo, "number": number, "sha": sha}
    return {**pr, "method": method} if method else pr


class Okayed(_Base):
    """
    okayed, for one agent. `api` is its address, `user` the person's id there and `token` the agent's token (agt_…);
    each comes from OKAYED_API, OKAYED_USER and OKAYED_TOKEN when left out. `AsyncOkayed` is the same for asyncio.

    Pass `http` to bring your own `httpx.Client`; you then close it yourself.
    """

    def __init__(
        self,
        api: str | None = None,
        user: str | None = None,
        token: str | None = None,
        *,
        http: httpx.Client | None = None,
    ) -> None:
        super().__init__(api, user, token)
        self._owned = http is None
        self._http = http or httpx.Client()

    def request(
        self, act: str, res: str | Sequence[str], why: str = "", *, ttl: int | None = None, ref: str | None = None
    ) -> Answer:
        """
        Files a request for one action on exact targets, and returns without waiting for the person.

        `ttl` is how many seconds the request stays open. `ref` is your own id for it, such as a tool call id: asking
        again with the same one returns the first request instead of filing another.
        """
        r = self._call("POST", "/requests", _ask_body(act, res, why, ttl, ref))
        return _answer(r["request"]["id"], r)

    def status(self, request: str, wait: float = 0) -> Answer:
        """The request's state now, or as soon as it's decided within `wait` seconds (20 at most)."""
        return _answer(request, self._call("GET", _status_path(request, wait)))

    def wait_for(self, request: str, timeout: float = 300) -> Answer:
        """Waits until the request is decided or `timeout` seconds pass. Returns the last answer either way."""
        deadline = time.monotonic() + timeout
        while True:
            left = deadline - time.monotonic()
            a = self.status(request, left)
            if a.status != "pending" or left <= 0:
                return a

    def ask(
        self,
        act: str,
        res: str | Sequence[str],
        why: str = "",
        *,
        timeout: float = 300,
        ttl: int | None = None,
        ref: str | None = None,
    ) -> Answer:
        """Files a request and waits for the answer: the one call most agents need before acting."""
        first = self.request(act, res, why, ttl=ttl, ref=ref)
        return first if _settled(first) else self.wait_for(first.request, timeout)

    def use_key(self, key: str) -> None:
        """
        Ties this agent's permissions to its public key (see `okayed.signed`). Setting the same key again is fine;
        only the person can change it to another.
        """
        self._call("PUT", "/key", {"key": key})

    def tool(self, name: str, permission: Answer | Event, /, **input: Any) -> dict[str, Any]:
        """Has okayed do the thing itself, with a credential this agent never sees. It spends one use."""
        return self._call("POST", f"/tools/{quote(name)}", {**input, "grant": event_of(permission)})

    def merge(
        self, permission: Answer | Event, owner: str, repo: str, number: int, sha: str, *, method: str | None = None
    ) -> dict[str, Any]:
        """Merges a pull request through okayed. `method` is merge, squash or rebase."""
        return self.tool("github/merge", permission, **_merge_input(owner, repo, number, sha, method))

    def deploy(self, permission: Answer | Event, site: str, env: str) -> dict[str, Any]:
        """Deploys a site environment through okayed (Cloudflare Pages)."""
        return self.tool("cloudflare/deploy", permission, site=site, env=env)

    def _call(self, method: str, path: str, body: object = None) -> dict[str, Any]:
        return _read(self._http.send(self._build(self._http, method, path, body), auth=None, follow_redirects=False))

    def close(self) -> None:
        if self._owned:
            self._http.close()

    def __enter__(self) -> Okayed:
        return self

    def __exit__(self, t: type[BaseException] | None, e: BaseException | None, tb: TracebackType | None) -> None:
        self.close()


class AsyncOkayed(_Base):
    """`Okayed` for asyncio and trio. The methods are the same, awaited."""

    def __init__(
        self,
        api: str | None = None,
        user: str | None = None,
        token: str | None = None,
        *,
        http: httpx.AsyncClient | None = None,
    ) -> None:
        super().__init__(api, user, token)
        self._owned = http is None
        self._http = http or httpx.AsyncClient()

    async def request(
        self, act: str, res: str | Sequence[str], why: str = "", *, ttl: int | None = None, ref: str | None = None
    ) -> Answer:
        """See `Okayed.request`."""
        r = await self._call("POST", "/requests", _ask_body(act, res, why, ttl, ref))
        return _answer(r["request"]["id"], r)

    async def status(self, request: str, wait: float = 0) -> Answer:
        """See `Okayed.status`."""
        return _answer(request, await self._call("GET", _status_path(request, wait)))

    async def wait_for(self, request: str, timeout: float = 300) -> Answer:
        """See `Okayed.wait_for`."""
        deadline = time.monotonic() + timeout
        while True:
            left = deadline - time.monotonic()
            a = await self.status(request, left)
            if a.status != "pending" or left <= 0:
                return a

    async def ask(
        self,
        act: str,
        res: str | Sequence[str],
        why: str = "",
        *,
        timeout: float = 300,
        ttl: int | None = None,
        ref: str | None = None,
    ) -> Answer:
        """See `Okayed.ask`."""
        first = await self.request(act, res, why, ttl=ttl, ref=ref)
        return first if _settled(first) else await self.wait_for(first.request, timeout)

    async def use_key(self, key: str) -> None:
        """See `Okayed.use_key`."""
        await self._call("PUT", "/key", {"key": key})

    async def tool(self, name: str, permission: Answer | Event, /, **input: Any) -> dict[str, Any]:
        """See `Okayed.tool`."""
        return await self._call("POST", f"/tools/{quote(name)}", {**input, "grant": event_of(permission)})

    async def merge(
        self, permission: Answer | Event, owner: str, repo: str, number: int, sha: str, *, method: str | None = None
    ) -> dict[str, Any]:
        """See `Okayed.merge`."""
        return await self.tool("github/merge", permission, **_merge_input(owner, repo, number, sha, method))

    async def deploy(self, permission: Answer | Event, site: str, env: str) -> dict[str, Any]:
        """See `Okayed.deploy`."""
        return await self.tool("cloudflare/deploy", permission, site=site, env=env)

    async def _call(self, method: str, path: str, body: object = None) -> dict[str, Any]:
        request = self._build(self._http, method, path, body)
        return _read(await self._http.send(request, auth=None, follow_redirects=False))

    async def aclose(self) -> None:
        if self._owned:
            await self._http.aclose()

    async def __aenter__(self) -> AsyncOkayed:
        return self

    async def __aexit__(self, t: type[BaseException] | None, e: BaseException | None, tb: TracebackType | None) -> None:
        await self.aclose()
