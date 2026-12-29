// What a browser has and JavaScriptCore on its own doesn't: only as much as the checks use, and strict where a browser
// is forgiving. `random` is the app's, from CryptoKit. This has to be loaded before anything else is.

declare const random: ((length: number) => ArrayLike<number>) | undefined;
const g = globalThis as unknown as Record<string, unknown>;

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

g.TextEncoder ??= class {
  encode(s = ""): Uint8Array {
    const out: number[] = [];
    // One character at a time and not one unit: a pair is one character, and half a pair on its own is written as U+FFFD.
    for (const ch of s) {
      let c = ch.codePointAt(0)!;
      if (c >= 0xd800 && c < 0xe000) c = 0xfffd;
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
      else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
      else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    return Uint8Array.from(out);
  }
};

/** Always as `fatal` has it: bytes that aren't UTF-8 are an error and never a guess. */
g.TextDecoder ??= class {
  private keep: boolean;
  constructor(_label = "utf-8", { ignoreBOM = false }: { ignoreBOM?: boolean } = {}) {
    this.keep = ignoreBOM;
  }
  decode(bytes: Uint8Array = new Uint8Array(0)): string {
    let escaped = "";
    for (const b of bytes) escaped += b < 128 && b !== 37 ? String.fromCharCode(b) : `%${(b < 16 ? "0" : "") + b.toString(16)}`;
    let text: string;
    try {
      text = decodeURIComponent(escaped);
    } catch {
      throw new TypeError("not UTF-8");
    }
    return !this.keep && text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  }
};

g.btoa ??= (s: string): string => {
  let out = "";
  for (let i = 0; i < s.length; i += 3) {
    const n = (s.charCodeAt(i) << 16) | ((s.charCodeAt(i + 1) || 0) << 8) | (s.charCodeAt(i + 2) || 0);
    out += LETTERS[n >> 18]! + LETTERS[(n >> 12) & 63]! + (i + 1 < s.length ? LETTERS[(n >> 6) & 63]! : "=") + (i + 2 < s.length ? LETTERS[n & 63]! : "=");
  }
  return out;
};

g.atob ??= (s: string): string => {
  const text = s.replace(/=+$/, "");
  if (text.length % 4 === 1) throw new TypeError("not base64");
  let out = "";
  let held = 0;
  let bits = 0;
  for (const ch of text) {
    const v = LETTERS.indexOf(ch);
    if (v < 0) throw new TypeError("not base64");
    held = ((held << 6) | v) & 0xffff;
    if ((bits += 6) >= 8) out += String.fromCharCode((held >> (bits -= 8)) & 255);
  }
  return out;
};

/** A site's origin and nothing else, which is all the passkey check asks about. */
g.URL ??= class {
  hostname: string;
  constructor(text: string) {
    const host = /^https?:\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)*)(?::\d{1,5})?$/.exec(text)?.[1];
    if (!host) throw new TypeError("not an origin");
    this.hostname = host;
  }
};

g.crypto ??= {
  getRandomValues<T extends Uint8Array>(into: T): T {
    if (typeof random !== "function") throw new Error("no random numbers");
    const got = random(into.byteLength);
    if (got.length !== into.byteLength) throw new Error("no random numbers");
    into.set(got);
    return into;
  },
};
