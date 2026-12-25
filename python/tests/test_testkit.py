"""Signs the test kit's valid requests again with this client. The kit's own checker, which shares no code, decides."""

from __future__ import annotations

import base64
import json
import runpy
import time
from pathlib import Path
from typing import Any

import pytest

from okayed.signed import AgentKey, grant_headers

KIT = Path(__file__).parents[2] / "testkit"
REQUESTS = json.loads((KIT / "requests.json").read_text("utf-8"))
VALID = [c for c in REQUESTS["cases"] if c["expect"] == "ok"]
check_request = runpy.run_path(str(KIT / "check.py"))["check_request"]


@pytest.mark.parametrize("case", VALID, ids=lambda c: c["name"])
def test_the_kit_accepts_what_this_signs(case: dict[str, Any], monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(time, "time", lambda: case["now"])
    key = AgentKey(bytes.fromhex(REQUESTS["keys"]["agent"]["secret"]))
    assert key.public == REQUESTS["keys"]["agent"]["public"]
    request = case["request"]
    grant = json.loads(base64.urlsafe_b64decode(request["headers"]["okayed-grant"] + "=="))
    headers = grant_headers(grant, key, request["method"], request["url"], request["body"].encode())
    assert headers["okayed-proof"] != request["headers"]["okayed-proof"]

    signed = {**case, "request": {**request, "headers": headers}}
    assert check_request(signed, REQUESTS["issuer"]) == "ok"
    assert (
        check_request({**signed, "request": {**signed["request"], "body": "changed"}}, REQUESTS["issuer"]) == "invalid"
    )


def test_the_kit_has_valid_requests() -> None:
    assert VALID
