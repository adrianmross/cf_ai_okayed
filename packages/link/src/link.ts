import { bytesToHex, fromB64, KIND, openGrantEvent, readRest, restHash, sha256Hex, signEvent, toB64, verifyEvent, type NostrEvent, type Received } from "@okayed/grant";
import { cardOf, descriptionOf, hex, linkSeal, readLink, type LinkCard } from "./card.ts";

// A direct link between a reader's page and a holder's, opened by two seals:
//
//   1. the reader shows a seal, and the holder's camera reads it
//   2. the holder shows one back, and the reader's camera reads it
//   3. the two are connected. The reader says who it is, the holder's person agrees, and the rest comes over
//
// The certificates on both ends are the ones in the seals, so what arrives came from the device whose seal the camera
// read. That says nothing about the permission: the reader checks the rest as it would from anywhere (`checkRest`).

/** The most that's sent in one message; every browser takes this much. */
const CHUNK = 16_000;
/** The most either side will take in all. The rest is at most 64 KB, and it's sent as text. */
const MOST = 128_000;
const LABEL = "okayed/v0";

export interface LinkOptions {
  /** How long to wait for this device's own address, in milliseconds. */
  gather?: number;
  /** How long to wait for the other side to connect once both seals are read. */
  connect?: number;
}

/** An open link. What went into it can only have come from the two devices whose seals were read. */
export interface Link {
  /** A hash of both certificates. The same on both sides, and different if anybody stands between them. */
  readonly id: string;
  send(message: unknown): void;
  /** The next message. Rejects when the link closes or nothing comes in time. */
  next(timeout?: number): Promise<unknown>;
  /** The other device's address, as this browser has it. Not every browser says. */
  route(): Promise<string | undefined>;
  close(): void;
}

// No servers are named, so the browser offers only its addresses on the networks it's on, and nobody else is told.
const connection = () => new RTCPeerConnection({ iceServers: [] });

async function gathered(pc: RTCPeerConnection, timeout: number): Promise<string> {
  if (pc.iceGatheringState !== "complete") {
    await new Promise<void>((done) => {
      const end = setTimeout(done, timeout);
      pc.addEventListener("icegatheringstatechange", () => {
        if (pc.iceGatheringState !== "complete") return;
        clearTimeout(end);
        done();
      });
    });
  }
  return pc.localDescription!.sdp;
}

function linked(pc: RTCPeerConnection, channel: Promise<RTCDataChannel>, id: string, timeout: number): Promise<Link> {
  return new Promise((resolve, reject) => {
    const fail = (why: string) => {
      clearTimeout(end);
      pc.close();
      reject(new Error(why));
    };
    const end = setTimeout(() => fail("the two devices couldn't reach each other: are they on the same network?"), timeout);
    pc.addEventListener("connectionstatechange", () => pc.connectionState === "failed" && fail("the two devices couldn't reach each other: are they on the same network?"));
    void channel.then((ch) => {
      const come: unknown[] = [];
      const waiting: { yes: (m: unknown) => void; no: (e: Error) => void }[] = [];
      let part = "";
      let gone = false;
      const close = () => {
        gone = true;
        pc.close();
        for (const w of waiting.splice(0)) w.no(new Error("the link closed"));
      };
      ch.addEventListener("message", (e: MessageEvent) => {
        // A chunk starts with 1 when more follows and 0 when it's the last.
        if (typeof e.data !== "string" || part.length + e.data.length > MOST) return close();
        part += e.data.slice(1);
        if (e.data[0] === "1") return;
        let message: unknown;
        try {
          message = JSON.parse(part);
        } catch {
          return close();
        }
        part = "";
        const w = waiting.shift();
        if (w) w.yes(message);
        else if (come.length < 8) come.push(message);
        else close();
      });
      ch.addEventListener("close", close);
      const open = () => {
        clearTimeout(end);
        resolve({
          id,
          send(message) {
            const text = JSON.stringify(message);
            if (text.length > MOST) throw new RangeError("this is too much for a link");
            for (let i = 0; i < text.length; i += CHUNK) ch.send((i + CHUNK < text.length ? "1" : "0") + text.slice(i, i + CHUNK));
          },
          next(wait = 60_000) {
            if (come.length) return Promise.resolve(come.shift());
            if (gone) return Promise.reject(new Error("the link closed"));
            return new Promise((yes, no) => {
              const w = { yes: (m: unknown) => (clearTimeout(late), yes(m)), no: (e: Error) => (clearTimeout(late), no(e)) };
              const late = setTimeout(() => (waiting.splice(waiting.indexOf(w), 1), no(new Error("nothing came"))), wait);
              waiting.push(w);
            });
          },
          async route() {
            const all = new Map<string, Record<string, unknown>>();
            (await pc.getStats()).forEach((v: { id: string }) => all.set(v.id, v as never));
            const used = [...all.values()].find((v) => v.type === "candidate-pair" && v.state === "succeeded" && v.nominated);
            const address = all.get(String(used?.remoteCandidateId))?.address;
            return typeof address === "string" && address ? address : undefined;
          },
          close,
        });
      };
      if (ch.readyState === "open") open();
      else ch.addEventListener("open", open);
    });
  });
}

const linkId = (reader: LinkCard, holder: LinkCard) => sha256Hex(`okayed/v0/link\n${hex(reader.certificate)}\n${hex(holder.certificate)}`);

/** The reader's side: a seal to show, then the link once the holder's seal is read. */
export async function openLink({ gather = 2000, connect = 20_000 }: LinkOptions = {}): Promise<{ seal: Uint8Array; join(holdersSeal: Uint8Array): Promise<Link>; close(): void }> {
  const pc = connection();
  const channel = pc.createDataChannel(LABEL);
  try {
    await pc.setLocalDescription(await pc.createOffer());
    const mine = cardOf(await gathered(pc, gather), "reader");
    return {
      seal: linkSeal(mine),
      async join(holdersSeal) {
        const theirs = readLink(holdersSeal);
        if (theirs.from !== "holder") throw new Error("that's another reader's seal");
        const link = linked(pc, Promise.resolve(channel), linkId(mine, theirs), connect);
        link.catch(() => {});
        await pc.setRemoteDescription(descriptionOf(theirs));
        return link;
      },
      close: () => pc.close(),
    };
  } catch (e) {
    pc.close();
    throw e;
  }
}

/** The holder's side, once it has read the reader's seal: a seal to show back, and the link when it's been read. */
export async function answerLink(readersSeal: Uint8Array, { gather = 2000, connect = 60_000 }: LinkOptions = {}): Promise<{ seal: Uint8Array; link: Promise<Link>; close(): void }> {
  const theirs = readLink(readersSeal);
  if (theirs.from !== "reader") throw new Error("that isn't a reader's seal");
  const pc = connection();
  try {
    const channel = new Promise<RTCDataChannel>((yes) => pc.addEventListener("datachannel", (e) => yes(e.channel), { once: true }));
    await pc.setRemoteDescription(descriptionOf(theirs));
    await pc.setLocalDescription(await pc.createAnswer());
    const mine = cardOf(await gathered(pc, gather), "holder");
    const link = linked(pc, channel, linkId(theirs, mine), connect);
    link.catch(() => {});
    return { seal: linkSeal(mine), link, close: () => pc.close() };
  } catch (e) {
    pc.close();
    throw e;
  }
}

// ---------- what's said over it ----------

/** Signed by the approver app that said yes, for this link alone: the device that approved is the one that's here. */
const PRESENCE = KIND.presence;

const presenceText = (link: string, rest: string, who: string) => JSON.stringify({ v: 0, link, rest, who });

/** The holder's side of the talk. `agree` shows the person who is asking, before anything is sent. */
export async function hand(link: Link, give: { rest: Uint8Array; status?: NostrEvent; approver?: Uint8Array }, agree: (who: string) => boolean | Promise<boolean>): Promise<boolean> {
  const hello = (await link.next()) as { who?: unknown };
  const who = typeof hello?.who === "string" ? hello.who.replace(/[\p{Cc}\p{Cf}]/gu, " ").trim().slice(0, 60) : "";
  if (!(await agree(who))) {
    link.send({ no: true });
    return false;
  }
  const hash = bytesToHex(restHash(give.rest));
  link.send({
    rest: toB64(give.rest),
    ...(give.status ? { status: give.status } : {}),
    ...(give.approver ? { here: signEvent({ kind: PRESENCE, created_at: Math.floor(Date.now() / 1000), tags: [], content: presenceText(link.id, hash, who) }, give.approver) } : {}),
  });
  return true;
}

export interface Taken extends Received {
  /**
   * The key of the approver app that signed for this link, if it's the one that approved the permission. Then the
   * device that said yes is the one at the other end. Nothing here says the permission wasn't taken back since.
   */
  present?: string;
}

/** The reader's side. What comes back still has to be checked, with `checkRest`. Throws if the holder says no. */
export async function take(link: Link, who: string): Promise<Taken> {
  link.send({ who });
  const got = (await link.next(120_000)) as { no?: boolean; rest?: unknown; status?: NostrEvent; here?: unknown };
  if (got?.no) throw new Error("they said no");
  if (typeof got?.rest !== "string") throw new Error("nothing this can read came");
  const rest = fromB64(got.rest);
  const present = got.here === undefined ? undefined : presentIn(got.here, link.id, rest, who);
  return { rest, ...(got.status ? { status: got.status } : {}), ...(present ? { present } : {}) };
}

function presentIn(here: unknown, link: string, rest: Uint8Array, who: string): string | undefined {
  if (!verifyEvent(here) || here.kind !== PRESENCE || here.content !== presenceText(link, bytesToHex(restHash(rest)), who)) throw new Error("the other device signed for another link");
  const open = openGrantEvent(readRest(rest).event);
  const approved = open.ok && open.grant.assurance.method === "approver" ? (open.grant.assurance.proof as { approver?: string } | undefined)?.approver : undefined;
  if (approved !== here.pubkey) throw new Error("the other device isn't the one that approved this");
  return here.pubkey;
}
