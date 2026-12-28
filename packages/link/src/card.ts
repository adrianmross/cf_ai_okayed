// What two devices need to know to connect directly, small enough for a still seal.
//
// A browser page can't be found over Bluetooth or NFC, and an iPhone's browsers have neither. What every phone's
// browser does have is WebRTC, which joins two pages on one network with no server once each knows three things
// about the other: the hash of its certificate, the name and password for the connection, and an address. Usually a
// server passes those on. Here each device shows them as a seal and the other's camera reads it.

/** The first byte of a link seal. */
export const LINK = 10;
/** What the larger still seal holds. An address that doesn't fit is left out. */
export const ROOM = 79;

export interface Address {
  /** An IPv4 or IPv6 address, or the `.local` name a browser gives out in place of one. */
  host: string;
  port: number;
}

export interface LinkCard {
  /** Who opened the link. The reader does, since its seal is read first. */
  from: "reader" | "holder";
  /** SHA-256 of this device's certificate for this one connection. */
  certificate: Uint8Array;
  user: string;
  password: string;
  addresses: Address[];
}

const B64 = /^(?:[A-Za-z0-9+/]{4})+$/;
const HEX = /^(?:[0-9a-f]{2})+$/;
const ICE = /^[A-Za-z0-9+/]+$/;
const V4 = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const LOCAL = /^([0-9a-f]{8})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{12})\.local$/;

const join = (...all: Uint8Array[]) => {
  const out = new Uint8Array(all.reduce((n, a) => n + a.length, 0));
  let i = 0;
  for (const a of all) out.set(a, (i += a.length) - a.length);
  return out;
};
export const unhex = (s: string) => Uint8Array.from(s.match(/../g) ?? [], (x) => Number.parseInt(x, 16));
export const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");

/** Text whose first byte says how it's written: 0 as it is, 64 as base64's bytes, 128 as hex's. Then how long it is. */
function short(s: string): Uint8Array {
  if (!ICE.test(s)) throw new Error("not a connection's name or password");
  const [how, bytes] = HEX.test(s) ? [128, unhex(s)] : B64.test(s) ? [64, Uint8Array.from(atob(s), (c) => c.charCodeAt(0))] : [0, new TextEncoder().encode(s)];
  if (bytes.length > 63) throw new Error("a connection's name or password is too long");
  return join(Uint8Array.of(how | bytes.length), bytes);
}

function v6(host: string): Uint8Array | undefined {
  try {
    // The URL parser writes every IPv6 address one way.
    const plain = new URL(`http://[${host}]`).hostname.slice(1, -1);
    const [head, tail] = plain.split("::") as [string, string | undefined];
    const groups = (s: string | undefined) => (s ? s.split(":") : []);
    const a = groups(head);
    const b = groups(tail);
    const all = [...a, ...Array<string>(8 - a.length - b.length).fill("0"), ...b];
    return all.length === 8 ? unhex(all.map((g) => g.padStart(4, "0")).join("")) : undefined;
  } catch {
    return undefined;
  }
}

/** 4, 6 or 1 (a `.local` name), then the port and the address. */
function address({ host, port }: Address): Uint8Array | undefined {
  const local = LOCAL.exec(host);
  const [type, bytes] = V4.test(host) ? [4, Uint8Array.from(host.split("."), Number)] : local ? [1, unhex(local.slice(1).join(""))] : [6, v6(host)];
  return bytes && port > 0 && port < 65_536 ? join(Uint8Array.of(type, port >> 8, port & 255), bytes) : undefined;
}

/** A link's seal: 57 bytes and an address or more, 79 at most. Throws when the device has no address to give. */
export function linkSeal(card: LinkCard): Uint8Array {
  if (card.certificate.length !== 32) throw new TypeError("a certificate's hash is 32 bytes");
  let out = join(Uint8Array.of(LINK, card.from === "reader" ? 0 : 1), card.certificate, short(card.user), short(card.password));
  const before = out.length;
  // Shortest first: a plain address works on more networks than a `.local` name, which has to be looked up.
  for (const a of card.addresses.map(address).filter((a) => a !== undefined).sort((a, b) => a.length - b.length)) {
    if (out.length + a.length <= ROOM) out = join(out, a);
  }
  if (out.length === before) throw new Error("this device isn't on a network the other could reach it on");
  return out;
}

export function readLink(seal: Uint8Array): LinkCard {
  let i = 0;
  const take = (n: number) => {
    if (n > seal.length - i) throw new Error("not a link");
    return seal.slice(i, (i += n));
  };
  const text = () => {
    const head = take(1)[0]!;
    const bytes = take(head & 63);
    const s = head & 128 ? hex(bytes) : head & 64 ? btoa(String.fromCharCode(...bytes)) : new TextDecoder().decode(bytes);
    // It's written into a connection's description, one line each, so nothing but what belongs there gets through.
    if (!ICE.test(s)) throw new Error("not a link");
    return s;
  };
  if (seal[0] !== LINK || seal[1]! > 1) throw new Error("not a link");
  i = 2;
  const certificate = take(32);
  const user = text();
  const password = text();
  if (user.length < 4 || password.length < 22) throw new Error("not a link");
  const addresses: Address[] = [];
  while (i < seal.length) {
    const [type, high, low] = take(3) as unknown as [number, number, number];
    const b = take(type === 4 ? 4 : type === 1 || type === 6 ? 16 : Infinity);
    const h = hex(b);
    const host = type === 4 ? b.join(".") : type === 1 ? `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}.local` : h.match(/.{4}/g)!.join(":");
    addresses.push({ host, port: (high << 8) | low });
  }
  if (!addresses.length) throw new Error("not a link");
  return { from: seal[1] === 0 ? "reader" : "holder", certificate, user, password, addresses };
}

// ---------- a browser's description of a connection, and back ----------

/** The few things in a browser's own description that the other side needs. */
export function cardOf(sdp: string, from: LinkCard["from"]): LinkCard {
  const line = (name: string) => new RegExp(`^a=${name}:(.+?)\\s*$`, "m").exec(sdp)?.[1];
  const print = /^sha-256 (.+)$/i.exec(line("fingerprint") ?? "")?.[1];
  const user = line("ice-ufrag");
  const password = line("ice-pwd");
  if (!print || !user || !password) throw new Error("this browser describes its connections in a way this can't read");
  const addresses = [...sdp.matchAll(/^a=candidate:\S+ 1 udp \d+ (\S+) (\d+) typ host/gim)].map((m) => ({ host: m[1]!, port: Number(m[2]) }));
  return { from, certificate: unhex(print.replace(/:/g, "").toLowerCase()), user, password, addresses };
}

/** The description the other side's browser would have sent. */
export function descriptionOf(card: LinkCard): { type: "offer" | "answer"; sdp: string } {
  const offer = card.from === "reader";
  return {
    type: offer ? "offer" : "answer",
    sdp: [
      "v=0", "o=- 1 1 IN IP4 0.0.0.0", "s=-", "t=0 0", "a=group:BUNDLE 0",
      "m=application 9 UDP/DTLS/SCTP webrtc-datachannel", "c=IN IP4 0.0.0.0", "a=mid:0",
      `a=ice-ufrag:${card.user}`, `a=ice-pwd:${card.password}`,
      `a=fingerprint:sha-256 ${hex(card.certificate).toUpperCase().match(/../g)!.join(":")}`,
      `a=setup:${offer ? "actpass" : "active"}`, "a=sctp-port:5000", "a=max-message-size:65536",
      ...card.addresses.map((a, i) => `a=candidate:${i + 1} 1 udp ${2_113_937_151 - i} ${a.host} ${a.port} typ host`),
      "a=end-of-candidates", "",
    ].join("\r\n"),
  };
}
