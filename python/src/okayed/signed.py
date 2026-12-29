"""For agents that take their permissions to other APIs: a key of their own, and requests signed with it."""

from __future__ import annotations

import base64
import hashlib
import ipaddress
import json
import secrets
import time
from dataclasses import dataclass, field
from typing import Any

import httpx

from ._types import Answer, Event, OkayedError, event_of

try:
    from btclib_libsecp256k1 import keys, ssa
except ImportError as e:
    raise ImportError("okayed.signed needs the 'signed' extra: install okayed[signed]") from e

__all__ = ["AgentKey", "async_request_with_grant", "grant_headers", "request_with_grant"]

PROOF_KIND = 27235


@dataclass(frozen=True)
class AgentKey:
    """
    An agent's key. `AgentKey()` makes a new one, and `AgentKey(secret)` is the one for a secret you saved. Keep
    `secret` with the agent's other secrets; okayed only ever sees `public`.
    """

    secret: bytes = field(default_factory=lambda: secrets.token_bytes(32), repr=False)
    """32 bytes."""
    public: str = field(init=False)
    """In hex: pass it to `Okayed.use_key`."""

    def __post_init__(self) -> None:
        object.__setattr__(self, "public", keys.pubkey_from_prvkey(self.secret)[1:].hex())


def request_with_grant(
    permission: Answer | Event,
    key: AgentKey,
    method: str,
    url: str,
    *,
    http: httpx.Client | None = None,
    **options: Any,
) -> httpx.Response:
    """
    Makes one request under a permission, signed with the agent's key. `options` are those of `httpx.Client.request`,
    such as `json`, `params` and `headers`. Each call signs afresh, so call it again to retry.

    A redirect raises: the signature is for one URL, and the permission shouldn't follow one to another site.
    """
    if http is None:
        with httpx.Client() as own:
            return request_with_grant(permission, key, method, url, http=own, **options)
    request = http.build_request(method, url, **options)
    request.read()
    request.headers.update(grant_headers(permission, key, request.method, request.url, request.content))
    return _no_redirect(http.send(request, follow_redirects=False))


async def async_request_with_grant(
    permission: Answer | Event,
    key: AgentKey,
    method: str,
    url: str,
    *,
    http: httpx.AsyncClient | None = None,
    **options: Any,
) -> httpx.Response:
    """`request_with_grant`, awaited."""
    if http is None:
        async with httpx.AsyncClient() as own:
            return await async_request_with_grant(permission, key, method, url, http=own, **options)
    request = http.build_request(method, url, **options)
    await request.aread()
    request.headers.update(grant_headers(permission, key, request.method, request.url, request.content))
    return _no_redirect(await http.send(request, follow_redirects=False))


def grant_headers(
    permission: Answer | Event, key: AgentKey, method: str, url: str | httpx.URL, body: bytes = b""
) -> dict[str, str]:
    """
    The two headers for one request, to send it with another HTTP library. Pass the exact URL (with its query) and
    body bytes you're about to send, send them within a minute, and don't follow redirects.
    """
    event = event_of(permission)
    grant = json.loads(event["content"])
    if grant.get("key") != key.public:
        raise ValueError("this permission isn't tied to this key: call use_key before asking")
    tags = [
        ["u", _as_received(httpx.URL(url))],
        ["method", method.upper()],
        ["payload", hashlib.sha256(body).hexdigest()],
        ["x", grant["id"]],
        ["nonce", secrets.token_hex(16)],
    ]
    return {"okayed-grant": _header(event), "okayed-proof": _header(_sign(tags, key))}


def _sign(tags: list[list[str]], key: AgentKey) -> Event:
    """A NIP-01 event of the NIP-98 kind, which names the request it was made for."""
    at = int(time.time())
    digest = hashlib.sha256(_json([0, key.public, at, PROOF_KIND, tags, ""])).digest()
    return {
        "kind": PROOF_KIND,
        "created_at": at,
        "tags": tags,
        "content": "",
        "pubkey": key.public,
        "id": digest.hex(),
        "sig": ssa.sign(digest, key.secret).hex(),
    }


def _json(value: object) -> bytes:
    return json.dumps(value, separators=(",", ":"), ensure_ascii=False).encode()


def _header(event: Event) -> str:
    return base64.urlsafe_b64encode(_json(dict(event))).rstrip(b"=").decode()


def _as_received(url: httpx.URL) -> str:
    """The URL as the API's side writes it: the WHATWG form, without a fragment."""
    if url.scheme not in ("http", "https") or not url.raw_host:
        raise ValueError("the URL must be a full http or https one")
    if url.userinfo:
        raise ValueError("the URL can't carry a user name or password")
    host = url.raw_host.decode()
    if ":" in host:
        host = f"[{ipaddress.IPv6Address(host).compressed}]"
    port = f":{url.port}" if url.port is not None else ""
    path, mark, query = url.raw_path.decode().partition("?")
    # httpx sends these two as they are; the API's side rewrites them.
    path = path.replace("\\", "/")
    query = query.replace("'", "%27")
    return f"{url.scheme}://{host}{port}{path or '/'}{mark}{query}"


def _no_redirect(r: httpx.Response) -> httpx.Response:
    if r.has_redirect_location:
        r.close()
        raise OkayedError(
            r.status_code, "the API redirected the request, and a permission is only sent where it was meant to go"
        )
    return r
