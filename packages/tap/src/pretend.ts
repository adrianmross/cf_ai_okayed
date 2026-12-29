import { concatBytes, hexToBytes, randomBytes } from "@noble/hashes/utils.js";
import { half, mac, open, pad, same, seal, unpad, ZERO, block } from "./aes.ts";
import { crc32, sessionKeys, type Session } from "./chip.ts";
import { makeTap } from "./link.ts";

// An NTAG 424 DNA made of software, for tests and for trying a tap with no card. It knows the commands okayed sends
// and nothing else. It shares this package's idea of the chip, so passing with it isn't proof about a real one.

const u16 = (n: number) => Uint8Array.of(n & 255, n >> 8);

export class PretendCard {
  readonly uid: Uint8Array;
  keys = Array.from({ length: 5 }, () => ZERO.slice());
  versions = [0, 0, 0, 0, 0];
  count = 0;
  file = new Uint8Array(256);
  settings?: Uint8Array;
  /** Commands it still answers. Lower it to pull the card away halfway. */
  battery = Infinity;
  private session?: Session;
  private opened = 0;
  private asked?: { number: number; b: Uint8Array };

  constructor(uid: Uint8Array = concatBytes(Uint8Array.of(4), randomBytes(6))) {
    this.uid = uid;
  }

  /** What a phone reads at a tap. The chip counts it and, once set up, writes its part of the link. */
  tap(): string {
    this.session = undefined;
    this.count++;
    const url = "https://" + new TextDecoder().decode(this.file.slice(7, 2 + this.file[1]!));
    if (!this.settings) return url;
    const at = this.settings[6]! + 1;
    return url.slice(0, at) + makeTap({ uid: this.uid, count: this.count }, { link: this.keys[1]!, hide: this.keys[2]! }, randomBytes(5)) + url.slice(at + 48);
  }

  send(c: Uint8Array): Uint8Array {
    if (this.battery-- <= 0) throw new Error("the card is gone");
    const say = (code: number, bytes: Uint8Array = new Uint8Array(0)) => concatBytes(bytes, Uint8Array.of(code >> 8, code & 255));
    if (c[0] === 0) {
      if (c[1] === 0xa4) return (this.session = undefined), say(0x9000);
      if (c[1] === 0xd6) {
        if (this.settings) return say(0x6982);
        this.file.set(c.subarray(5, 5 + c[4]!), (c[2]! << 8) | c[3]!);
        return say(0x9000);
      }
      return say(0x6d00);
    }
    const body = c.length > 5 ? c.slice(5, -1) : new Uint8Array(0);
    if (c[1] === 0x71) {
      this.session = undefined;
      this.asked = { number: body[0]!, b: randomBytes(16) };
      return say(0x91af, seal(this.keys[body[0]!]!, ZERO, this.asked.b));
    }
    if (c[1] === 0xaf && this.asked) {
      const { number, b } = this.asked;
      const key = this.keys[number]!;
      this.asked = undefined;
      const got = open(key, ZERO, body);
      if (!same(got.subarray(16), concatBytes(b.subarray(1), b.subarray(0, 1)))) return say(0x91ae);
      const a = got.slice(0, 16);
      const id = randomBytes(4);
      this.session = { id, ...sessionKeys(key, a, b), count: 0 };
      this.opened = number;
      return say(0x9100, seal(key, ZERO, concatBytes(id, a.subarray(1), a.subarray(0, 1), new Uint8Array(12))));
    }
    const s = this.session;
    if (!s) return say(0x919d);
    const cmd = c[1]!;
    const signed = body.slice(-8);
    const rest = body.slice(0, -8);
    if (!same(signed, half(mac(s.mac, concatBytes(Uint8Array.of(cmd), u16(s.count), s.id, rest))))) return (this.session = undefined), say(0x911e);
    const ivOf = (way: string) => block(s.enc, concatBytes(hexToBytes(way), s.id, u16(s.count), new Uint8Array(8)));
    const plain = () => unpad(open(s.enc, ivOf("a55a"), rest.slice(1)));
    const reply = (make: () => Uint8Array = () => new Uint8Array(0)) => {
      s.count++;
      const out = make();
      return say(0x9100, concatBytes(out, half(mac(s.mac, concatBytes(Uint8Array.of(0), u16(s.count), s.id, out)))));
    };
    if (cmd === 0x51) return reply(() => seal(s.enc, ivOf("5aa5"), pad(this.uid)));
    if (this.opened !== 0) return say(0x919d);
    if (cmd === 0x64) return reply(() => Uint8Array.of(this.versions[rest[0]!]!));
    if (cmd === 0x5f) {
      this.settings = plain();
      return reply();
    }
    if (cmd === 0xc4) {
      const number = rest[0]!;
      const data = plain();
      const key = data.slice(0, 16).map((x, i) => (number === 0 ? x : x ^ this.keys[number]![i]!));
      if (number !== 0 && !same(crc32(key), data.slice(17))) return (this.session = undefined), say(0x911e);
      this.keys[number] = key;
      this.versions[number] = data[16]!;
      if (number !== 0) return reply();
      this.session = undefined;
      return say(0x9100);
    }
    return say(0x911c);
  }
}
