from __future__ import annotations

import json
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any, Literal, TypeAlias

Status: TypeAlias = Literal["pending", "granted", "denied", "expired"]

Event: TypeAlias = Mapping[str, Any]
"""A signed event, as okayed sent it. Pass it on unchanged, or its signature stops matching."""


class OkayedError(Exception):
    """okayed refused a call or didn't answer it properly. A person saying no isn't an error: see `Answer.status`."""

    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status
        """The HTTP status."""


@dataclass(frozen=True)
class Grant:
    """What was allowed. It's a copy to read; whoever acts on the permission checks the signed event instead."""

    id: str
    act: str
    res: list[str]
    aud: str
    exp: int
    """Unix seconds."""
    uses: int
    when: list[dict[str, Any]]
    assurance: dict[str, Any]
    key: str | None = None
    """The agent public key it is tied to, if any."""


@dataclass(frozen=True)
class Answer:
    """Where a request stands. It is true only when granted, so `if okayed.ask(...):` is safe."""

    request: str
    status: Status
    reason: str | None = None
    event: Event | None = None
    """The signed grant, once granted: what a tool checks."""
    grant: Grant | None = None

    def __bool__(self) -> bool:
        return self.status == "granted" and self.event is not None


def read_grant(event: Event) -> Grant:
    g = json.loads(event["content"])
    return Grant(
        id=g["id"],
        act=g["act"],
        res=g["res"],
        aud=g["aud"],
        exp=g["exp"],
        uses=g["uses"],
        when=g["when"],
        assurance=g["assurance"],
        key=g.get("key"),
    )


def event_of(permission: Answer | Event) -> Event:
    """The signed grant in an answer, or the event itself."""
    if not isinstance(permission, Answer):
        return permission
    if permission.event is None:
        raise ValueError(f"this request is {permission.status}, so there is no permission to use")
    return permission.event


def pr_resource(owner: str, repo: str, number: int, sha: str) -> str:
    """The exact resource for a pull request at a commit, as okayed names it."""
    return f"github:{owner}/{repo}/pull/{number}@{sha.lower()}"
