from __future__ import annotations

import json
import subprocess
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import httpx
import pytest

HERE = Path(__file__).parent


@dataclass
class Person:
    """Someone with an okayed of their own and one agent. What they do goes through the same HTTP API as the app."""

    api: str
    other_api: str
    user: str
    owner: str
    token: str

    def call(self, method: str, path: str, body: object = None) -> Any:
        headers = {"authorization": f"Bearer {self.owner}"}
        r = httpx.request(method, f"{self.api}/api/u/{self.user}{path}", json=body, headers=headers)
        r.raise_for_status()
        return r.json()

    def allow(self, act: str) -> None:
        self.call("PUT", "/policy", {"rules": [{"id": "r", "effect": "allow", "act": act}]})

    def ask_me(self) -> None:
        self.call("PUT", "/policy", {"rules": []})


@pytest.fixture(scope="session")
def servers() -> Iterator[dict[str, str]]:
    p = subprocess.Popen(["node", str(HERE / "servers.mjs")], stdout=subprocess.PIPE, text=True)
    try:
        assert p.stdout
        line = p.stdout.readline()
        assert line, "the test servers didn't start: run pnpm install at the root of the repository"
        yield json.loads(line)
    finally:
        p.terminate()
        p.wait()


@pytest.fixture
def person(servers: dict[str, str]) -> Person:
    made = httpx.post(f"{servers['okayed']}/api/users").json()
    p = Person(servers["okayed"], servers["api"], made["userId"], made["ownerToken"], "")
    p.token = p.call("POST", "/agents", {"name": "Python"})["token"]
    p.ask_me()
    return p
