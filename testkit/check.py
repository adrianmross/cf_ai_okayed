"""Checks the test kit with a second implementation, in Python's standard library only: python3 testkit/check.py

It shows that docs/grant-format.md and docs/verify.md are enough to build a compatible verifier. It's written to be
read, not to be fast or used in production.
"""
import base64
import hashlib
import json
import pathlib
import sys
from urllib.parse import urlsplit

P = 2**256 - 2**32 - 977
N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141
G = (
    0x79BE667EF9DCBBAC55A06295CE870B07029BFCDB2DCE28D959F2815B16F81798,
    0x483ADA7726A3C4655DA4FBFC0E1108A8FD17B448A68554199C47D08FFB10D4B8,
)
B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"


def sha256(b):
    return hashlib.sha256(b).digest()


# ---------- secp256k1 ----------


def add(a, b):
    if a is None or b is None:
        return a or b
    if a[0] == b[0]:
        if a[1] != b[1]:
            return None
        m = 3 * a[0] * a[0] * pow(2 * a[1], -1, P) % P
    else:
        m = (b[1] - a[1]) * pow(b[0] - a[0], -1, P) % P
    x = (m * m - a[0] - b[0]) % P
    return x, (m * (a[0] - x) - a[1]) % P


def mul(k, pt):
    out = None
    while k:
        if k & 1:
            out = add(out, pt)
        pt = add(pt, pt)
        k >>= 1
    return out


def point(x):
    """The point with this x and an even y, or None."""
    y = pow(x**3 + 7, (P + 1) // 4, P)
    if x >= P or y * y % P != (x**3 + 7) % P:
        return None
    return x, y if y % 2 == 0 else P - y


def schnorr_ok(pubkey, msg, sig):
    """BIP-340."""
    pt = point(int.from_bytes(pubkey, "big"))
    r, s = int.from_bytes(sig[:32], "big"), int.from_bytes(sig[32:], "big")
    if pt is None or len(sig) != 64 or r >= P or s >= N:
        return False
    tag = sha256(b"BIP0340/challenge")
    e = int.from_bytes(sha256(tag + tag + sig[:32] + pubkey + msg), "big") % N
    got = add(mul(s, G), mul(N - e, pt))
    return got is not None and got[1] % 2 == 0 and got[0] == r


def ecdsa_ok(pt, msg, sig):
    """ES256K with low S, as UCANs need."""
    r, s = int.from_bytes(sig[:32], "big"), int.from_bytes(sig[32:], "big")
    if len(sig) != 64 or not 0 < r < N or not 0 < s <= N // 2:
        return False
    w = pow(s, -1, N)
    z = int.from_bytes(sha256(msg), "big")
    got = add(mul(z * w % N, G), mul(r * w % N, pt))
    return got is not None and got[0] % N == r


# ---------- events ----------


def is_hex(s, n):
    return isinstance(s, str) and len(s) == n and all(c in "0123456789abcdef" for c in s)


def compact(v):
    return json.dumps(v, ensure_ascii=False, separators=(",", ":"))


def jcs(v):
    """RFC 8785, for the values grants hold: no fractions."""
    if isinstance(v, dict):
        keys = sorted(v, key=lambda k: k.encode("utf-16-be"))
        return "{" + ",".join(compact(k) + ":" + jcs(v[k]) for k in keys) + "}"
    if isinstance(v, list):
        return "[" + ",".join(map(jcs, v)) + "]"
    return compact(v)


def event_ok(e):
    """NIP-01: the id is the hash of the event, and the signature is over the id."""
    if not isinstance(e, dict) or not is_hex(e.get("pubkey"), 64) or not is_hex(e.get("id"), 64) or not is_hex(e.get("sig"), 128):
        return False
    body = compact([0, e["pubkey"], e["created_at"], e["kind"], e["tags"], e["content"]])
    return sha256(body.encode()).hex() == e["id"] and schnorr_ok(bytes.fromhex(e["pubkey"]), bytes.fromhex(e["id"]), bytes.fromhex(e["sig"]))


def tag(e, name):
    return next((t[1] for t in e["tags"] if t[0] == name), None)


def open_grant(e, issuer):
    if not event_ok(e) or e["kind"] != 4841 or e["pubkey"] != issuer:
        return None
    try:
        g = json.loads(e["content"])
    except ValueError:
        return None
    if g.get("v") != 0 or jcs(g) != e["content"] or g["iss"] != issuer:
        return None
    if sha256(jcs({k: v for k, v in g.items() if k != "id"}).encode()).hex() != g["id"]:
        return None
    if type(g.get("nbf")) is not int or type(g.get("exp")) is not int:
        return None
    if tag(e, "expiration") != str(g["exp"]) or tag(e, "x") != g["id"] or not g["res"] or g["uses"] < 1:
        return None
    if "key" in g and not (is_hex(g["key"], 64) and point(int(g["key"], 16))):
        return None
    return g


# ---------- requests ----------


def from_header(v):
    try:
        return json.loads(base64.b64decode(v + "=" * (-len(v) % 4), altchars="-_", validate=True))
    except (ValueError, TypeError):
        return None


def plain_url(url):
    u = urlsplit(url)
    return f"{u.scheme.lower()}://{u.netloc.lower()}{u.path or '/'}" + (f"?{u.query}" if u.query else "")


def check_request(case, issuer):
    now, needs, req = case["now"], case["needs"], case["request"]
    event = from_header(req["headers"].get("okayed-grant"))
    if event is None:
        return "missing"
    g = open_grant(event, issuer)
    if g is None or "key" not in g:
        return "invalid"
    if not g["nbf"] <= now < g["exp"] or needs["act"] != g["act"] or needs["res"] not in g["res"]:
        return "refused"
    for w in g["when"]:
        if w["c"] == "before":
            held = now < w["v"]
        else:
            held = w["c"] == "checks.pass" and needs.get("facts", {}).get("checks.pass") is True
        if not held:
            return "refused"
    p = from_header(req["headers"].get("okayed-proof"))
    if p is None or not event_ok(p) or p["kind"] != 27235 or p["pubkey"] != g["key"]:
        return "invalid"
    names = [t[0] for t in p["tags"]]
    want = {"x": g["id"], "u": plain_url(req["url"]), "method": req["method"], "payload": sha256(req["body"].encode()).hex()}
    if len(set(names)) != len(names) or abs(now - p["created_at"]) > 60 or any(tag(p, k) != v for k, v in want.items()):
        return "invalid"
    return "ok"


def accept_answer(answer, issuer, about):
    r = answer.get("receipt")
    if answer.get("ok") is not True or not event_ok(r) or r["kind"] != 4843 or r["pubkey"] != issuer:
        return False
    content = json.loads(r["content"])
    return all(content.get(k) == v for k, v in about.items())


# ---------- UCANs ----------


def cbor(v):
    """DAG-CBOR, for the values a delegation holds."""

    def head(kind, n):
        if n < 24:
            return bytes([kind << 5 | n])
        size = next(i for i in range(4) if n < 1 << (8 << i))
        return bytes([kind << 5 | 24 + size]) + n.to_bytes(1 << size, "big")

    if isinstance(v, int):
        return head(0, v) if v >= 0 else head(1, -1 - v)
    if isinstance(v, bytes):
        return head(2, len(v)) + v
    if isinstance(v, str):
        return head(3, len(v.encode())) + v.encode()
    if isinstance(v, list):
        return head(4, len(v)) + b"".join(map(cbor, v))
    keys = sorted(v, key=lambda k: (len(k.encode()), k.encode()))
    return head(5, len(v)) + b"".join(cbor(k) + cbor(v[k]) for k in keys)


def did_point(did):
    n = 0
    for c in did.removeprefix("did:key:z"):
        n = n * 58 + B58.index(c)
    raw = n.to_bytes(35, "big")
    return point(int.from_bytes(raw[3:], "big")) if raw[:3] == b"\xe7\x01\x02" else None


def ucan_ok(token, kit):
    """The kit gives the payload, so this builds the signed bytes and looks for them, without a CBOR reader."""
    payload = {**kit["payload"], "nonce": bytes.fromhex(kit["payload"]["nonce"])}
    header = bytes([0x34, 0x01, 0xEC, 0x01, 0xE7, 0x01, 0x12, 0x71])
    body = cbor({"h": header, "ucan/dlg@1.0.0": payload})
    sig = token[3:67]
    return token == b"\x82\x58\x40" + sig + body and ecdsa_ok(did_point(kit["issuer"]), body, sig)


def main():
    here = pathlib.Path(__file__).parent
    kit = {n: json.loads((here / f"{n}.json").read_text("utf-8")) for n in ["jcs", "grants", "requests", "answers", "ucans"]}
    results = []
    for c in kit["jcs"]["cases"]:
        results.append(("jcs", c["name"], (jcs(c["value"]), sha256(jcs(c["value"]).encode()).hex()) == (c["canonical"], c["sha256"])))
    for c in kit["grants"]["cases"]:
        results.append(("grants", c["name"], (open_grant(c["event"], kit["grants"]["issuer"]) is not None) == c["valid"]))
    for c in kit["requests"]["cases"]:
        results.append(("requests", c["name"], check_request(c, kit["requests"]["issuer"]) == c["expect"]))
    for c in kit["answers"]["cases"]:
        results.append(("answers", c["name"], accept_answer(c["answer"], kit["answers"]["issuer"], kit["answers"]["request"]) == c["accept"]))
    for c in kit["ucans"]["cases"]:
        results.append(("ucans", c["name"], ucan_ok(base64.b64decode(c["token"]), kit["ucans"]) == c["valid"]))
    for file, name, ok in results:
        if not ok:
            print(f"✗ {file}: {name}")
    print(f"{sum(ok for *_, ok in results)} of {len(results)} cases agree")
    sys.exit(0 if all(ok for *_, ok in results) else 1)


if __name__ == "__main__":
    main()
