import { bytesToHex, hexToBytes, randomBytes } from "@noble/hashes/utils.js";
import { expect, it } from "vitest";
import { authenticate, changeKey, command, crc32, isThere, linkSettings, setUp, type Session, type Talk } from "../src/chip.ts";
import { cardKeys, checkTap, linkFor, resume, tapIn, whoTapped, type TalkState } from "../src/index.ts";
import { PretendCard } from "../src/pretend.ts";

const ZERO = new Uint8Array(16);
const hex = (b: Uint8Array) => bytesToHex(b).toUpperCase();

/** Runs a talk against answers written down beforehand, and returns what it sent. */
function against<T>(talk: Talk<T>, answers: string[]): { sent: string[]; came: T } {
  const sent: string[] = [];
  let step = talk.next();
  for (const a of answers) {
    sent.push(hex(step.value as Uint8Array));
    step = talk.next(hexToBytes(a));
  }
  if (!step.done) throw new Error("it wanted more");
  return { sent, came: step.value };
}

// Every value in the next three is from NXP's AN12196, tables 14, 18 and 25.
it("opens a session as NXP's example does", () => {
  const { sent, came } = against(authenticate(0, ZERO, () => hexToBytes("13C5DB8A5930439FC3DEF9A4C675360F")), ["A04C124213C186F22399D33AC2A3021591AF", "3FA64DB5446D1F34CD6EA311167F5E4985B89690C04A05F17FA7AB2F081206639100"]);
  expect(sent).toEqual(["9071000002000000", "90AF00002035C3E05A752E0144BAC0DE51C1F22C56B34408A23D8AEA266CAB947EA8E0118D00"]);
  expect(hex(came!.id)).toBe("9D00C4DF");
  expect(hex(came!.enc)).toBe("1309C877509E5A215007FF0ED19CA564");
  expect(hex(came!.mac)).toBe("4C6626F5E72EA694202139295C7A7FC7");
});

it("sets the file up as NXP's example does, and believes the chip's answer", () => {
  const s = (): Session => ({ id: hexToBytes("9D00C4DF"), enc: hexToBytes("1309C877509E5A215007FF0ED19CA564"), mac: hexToBytes("4C6626F5E72EA694202139295C7A7FC7"), count: 1 });
  const talk = () => command(s(), 0x5f, Uint8Array.of(2), hexToBytes("4000E0C1F121200000430000430000"));
  expect(against(talk(), ["57BFF87B1241E93D9100"]).sent).toEqual(["905F0000190261B6D97903566E84C3AE5274467E89EAD799B7C1A0EF7A0400"]);
  expect(() => against(talk(), ["57BFF87B1241E93E9100"])).toThrow(/changed what the card said/);
});

it("makes a key's checksum as NXP's example does", () => {
  expect(hex(crc32(hexToBytes("F3847D627727ED3BC9C4CC050489B966")))).toBe("789DFADC");
});

it("leaves out the last command's MAC, as a chip does", () => {
  const s: Session = { id: hexToBytes("7614281A"), enc: ZERO, mac: ZERO, count: 3 };
  expect(against(changeKey(s, 0, hexToBytes("5004BF991F408672B1EF00F08F9E8647")), ["9100"]).sent[0]).toMatch(/^90C400002900[0-9A-F]{80}00$/);
});

it("points the chip at the end of the link", () => {
  const link = linkFor("https://okayed.example.com/card");
  const settings = linkSettings(link);
  expect(hex(settings).slice(0, 12)).toBe("4000E0C1F121");
  const card = new PretendCard();
  run(card, (random) => setUp({ uid: card.uid, keys: cardKeys(randomBytes(32), card.uid), page: "https://okayed.example.com/card" }, random));
  const url = card.tap();
  expect(url.startsWith("https://okayed.example.com/card#tap=")).toBe(true);
  expect(url.length).toBe(link.length);
  expect(tapIn(url)).toBeDefined();
});

function run<T>(card: PretendCard, start: (random: (n: number) => Uint8Array) => Talk<T>): T {
  const state: TalkState = { seed: bytesToHex(randomBytes(32)), heard: [] };
  for (;;) {
    const step = resume(start, state);
    if ("done" in step) return step.done;
    state.heard.push(bytesToHex(card.send(step.send)));
  }
}

const page = "https://okayed.example.com/card";

it("sets up a card that then signs its links and answers when asked", () => {
  const root = randomBytes(32);
  const card = new PretendCard();
  const keys = cardKeys(root, card.uid);
  run(card, (r) => setUp({ uid: card.uid, keys, page }, r));
  const tap = tapIn(card.tap())!;
  const tapped = whoTapped(tap, keys.hide);
  expect(tapped).toEqual({ uid: card.uid, count: 1 });
  expect(checkTap(tap, tapped, keys.link)).toBe(true);
  expect(run(card, (r) => isThere(keys.link, r))).toBe(true);
  // One that only copied what a card said has no key to answer with.
  expect(run(new PretendCard(card.uid), (r) => isThere(keys.link, r))).toBe(false);
});

it("can be done again wherever the card was pulled away", () => {
  const root = randomBytes(32);
  for (let after = 0; after < 14; after++) {
    const card = new PretendCard();
    const keys = cardKeys(root, card.uid);
    const start = (r: (n: number) => Uint8Array) => setUp({ uid: card.uid, keys, page }, r);
    card.battery = after;
    try {
      run(card, start);
    } catch {}
    card.battery = Infinity;
    run(card, start);
    const tap = tapIn(card.tap())!;
    expect(checkTap(tap, whoTapped(tap, keys.hide), keys.link), `after ${after}`).toBe(true);
    expect(card.keys[0]).toEqual(keys.master);
  }
});

it("won't take over a card that has someone's keys, or one that isn't the one it was told of", () => {
  const card = new PretendCard();
  run(card, (r) => setUp({ uid: card.uid, keys: cardKeys(randomBytes(32), card.uid), page }, r));
  expect(() => run(card, (r) => setUp({ uid: card.uid, keys: cardKeys(randomBytes(32), card.uid), page }, r))).toThrow(/belongs to something else/);
  const uid = hexToBytes("04010203040506");
  expect(() => run(new PretendCard(), (r) => setUp({ uid, keys: cardKeys(randomBytes(32), uid), page }, r))).toThrow(/changed on the way/);
});
