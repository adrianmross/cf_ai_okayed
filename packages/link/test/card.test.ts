import { describe, expect, it } from "vitest";
import { cardOf, descriptionOf, linkSeal, readLink, ROOM, type LinkCard } from "../src/card.ts";

const certificate = Uint8Array.from({ length: 32 }, (_, i) => i * 7);
const card: LinkCard = { from: "reader", certificate, user: "aB3+", password: "abcdefghijklmnopqrstuv/+", addresses: [{ host: "192.168.1.20", port: 51234 }] };
const local = { host: "0f1e2d3c-4b5a-4678-8796-a5b4c3d2e1f0.local", port: 9 };

describe("a link's seal", () => {
  it("comes back as it was, for each kind of address and either side", () => {
    expect(linkSeal(card).length).toBe(64);
    for (const addresses of [card.addresses, [local], [{ host: "2001:0db8:0000:0000:0000:0000:0000:0042", port: 65535 }]]) {
      for (const from of ["reader", "holder"] as const) expect(readLink(linkSeal({ ...card, from, addresses }))).toEqual({ ...card, from, addresses });
    }
    expect(linkSeal({ ...card, addresses: [local] }).length).toBe(76);
  });

  it("takes Firefox's longer names, written in hex", () => {
    const ff = { ...card, user: "3f9a1c2e", password: "0123456789abcdef0123456789abcdef" };
    expect(readLink(linkSeal(ff))).toEqual(ff);
  });

  it("stays within a still seal, plain addresses first", () => {
    const seal = linkSeal({ ...card, addresses: [local, { host: "10.0.0.1", port: 1 }, { host: "10.0.0.2", port: 2 }, { host: "10.0.0.3", port: 3 }, { host: "10.0.0.4", port: 4 }] });
    expect(seal.length).toBeLessThanOrEqual(ROOM);
    expect(readLink(seal).addresses.map((a) => a.host)).toEqual(["10.0.0.1", "10.0.0.2", "10.0.0.3"]);
  });

  it("isn't made without an address, or from what isn't one", () => {
    for (const addresses of [[], [{ host: "not an address", port: 1 }], [{ host: "10.0.0.1", port: 0 }]]) expect(() => linkSeal({ ...card, addresses })).toThrow(/network/);
    expect(() => linkSeal({ ...card, user: "a\r\nb=c" })).toThrow();
  });

  it("isn't read when it's cut short or could write lines of its own", () => {
    const seal = linkSeal(card);
    for (const n of [0, 1, 2, 33, 40, 57, 60, 63]) expect(() => readLink(seal.subarray(0, n))).toThrow();
    // A name written as it is (type 0) with a line break in it.
    const bad = Uint8Array.of(...seal.subarray(0, 34), 6, ...new TextEncoder().encode("a\r\na=b"), ...seal.subarray(38));
    expect(() => readLink(bad)).toThrow();
  });
});

describe("a description", () => {
  it("goes to a card and back", () => {
    const { type, sdp } = descriptionOf(card);
    expect(type).toBe("offer");
    expect(cardOf(sdp, "reader")).toEqual(card);
    expect(descriptionOf({ ...card, from: "holder" })).toMatchObject({ type: "answer", sdp: expect.stringContaining("a=setup:active\r\n") });
  });

  it("leaves out addresses that aren't this device's own", () => {
    const { sdp } = descriptionOf(card);
    expect(cardOf(`${sdp}a=candidate:9 1 udp 1 203.0.113.5 4000 typ srflx raddr 0.0.0.0 rport 0\r\na=candidate:8 1 tcp 1 10.0.0.9 9 typ host tcptype active\r\n`, "reader").addresses).toEqual(card.addresses);
  });
});
