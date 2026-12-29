import { answerOf, bytesToHex, FACTS, factsOf, grantProof, hexToBytes, toB64, type Challenge, type FactName, type NostrEvent, type Shown } from "@okayed/grant";
import { cardKeys, checkTap, ChipError, hideKey, isThere, linkFor, resume, setUp, TAP, whoTapped, type Tapped, type TalkState } from "@okayed/tap";
import type { Clock, Randomness, Store } from "./ports.ts";
import { OkayedError, type AuditEntry } from "./records.ts";

// NFC cards that stand for a permission (docs/tap.md). A card's chip signs a new link at every tap, and whoever's
// phone read it brings that here. okayed answers with the same bytes a seal carries, signed just then.

/** A card, as its owner sees it. */
export interface TagRecord {
  /** The chip's own number. */
  uid: string;
  name: string;
  grant: string;
  /** What someone who taps it is shown: these fields, or the whole grant with the person's own words. */
  show: FactName[] | "all";
  addedAt: number;
  /** The last tap that counted. A chip counts every reading, and one at or below this is a link that's been used. */
  count: number;
  tappedAt?: number;
}

/** A card shows what it's for, where, how risky and until when. Whose it is and what was said stay back. */
const SHOWS: FactName[] = ["act", "res", "risk", "exp"];
/** How long a card is waited for, in seconds. */
const PATIENCE = 60;

interface TalkRecord extends TalkState {
  until: number;
  about: { do: "add"; uid: string; name: string; grant: string; show: TagRecord["show"]; page: string } | { do: "tap"; uid: string; challenge?: Challenge };
}

/** What comes next: a command for the card, which whoever is holding it passes on, or the end. */
export type TagStep<T> = { talk: string; send: string } | T;
export interface TapProof {
  /** A seal's bytes, as base64url: what `checkFacts` or `checkProof` reads. */
  proof: string;
  /** The card itself answered just now. Without it, this rests on a link that the card made since it was last checked. */
  live: boolean;
}

export interface TagDeps {
  store: Store;
  clock: Clock;
  random: Randomness;
  stamp(grant: string, challenge?: Challenge): Promise<NostrEvent>;
  facts(grant: string, show: readonly string[]): Promise<{ status: NostrEvent; shown: Shown[] }>;
  /** The grant's signed event and its sentence, or undefined if there's none. Inside a transaction, read through that. */
  grant(id: string, from?: Pick<Store, "get">): Promise<{ event: NostrEvent; sentence: string } | undefined>;
  audit(tx: Pick<Store, "get" | "put">, entry: Omit<AuditEntry, "at">): Promise<void>;
}

const showOf = (show: unknown): TagRecord["show"] => {
  if (show === undefined) return SHOWS;
  if (show === "all") return "all";
  if (!Array.isArray(show) || !show.length || !show.every((s) => (FACTS as readonly unknown[]).includes(s))) throw new OkayedError(400, `a card shows "all", or some of ${FACTS.join(", ")}`);
  return [...new Set(show as FactName[])];
};

export class Tags {
  private readonly d: TagDeps;
  constructor(d: TagDeps) {
    this.d = d;
  }

  async list(): Promise<TagRecord[]> {
    return [...(await this.d.store.list<TagRecord>("tag:")).values()];
  }

  /** Starts setting up a blank card for a permission. The phone holding it passes `send` to the card and the answer to `next`. */
  async add(grant: string, { uid, page, name, show }: { uid: unknown; page: unknown; name?: unknown; show?: unknown }): Promise<TagStep<{ tag: TagRecord }>> {
    if (typeof uid !== "string" || !/^[0-9a-f]{14}$/.test(uid)) throw new OkayedError(400, "a card's number is 14 characters of hex");
    if (!(await this.d.grant(grant))) throw new OkayedError(404, "no such grant");
    try {
      linkFor(String(page));
    } catch (e) {
      throw new OkayedError(400, e instanceof Error ? e.message : "that page can't go on a card");
    }
    return this.start({ do: "add", uid, name: typeof name === "string" && name.trim() ? name.trim().slice(0, 60) : "Card", grant, show: showOf(show), page: String(page) }) as Promise<TagStep<{ tag: TagRecord }>>;
  }

  async change(uid: string, { grant, show, name }: { grant?: unknown; show?: unknown; name?: unknown }): Promise<TagRecord> {
    if (grant !== undefined && !(typeof grant === "string" && (await this.d.grant(grant)))) throw new OkayedError(404, "no such grant");
    return this.d.store.transaction(async (tx) => {
      const tag = await tx.get<TagRecord>(`tag:${uid}`);
      if (!tag) throw new OkayedError(404, "no such card");
      if (typeof grant === "string") tag.grant = grant;
      if (show !== undefined) tag.show = showOf(show);
      if (typeof name === "string" && name.trim()) tag.name = name.trim().slice(0, 60);
      await tx.put(`tag:${uid}`, tag);
      return tag;
    });
  }

  /** The card stops standing for anything. Its keys can be made again, so it can be added again. */
  async remove(uid: string): Promise<void> {
    await this.d.store.transaction(async (tx) => {
      const tag = await tx.get<TagRecord>(`tag:${uid}`);
      if (!tag) throw new OkayedError(404, "no such card");
      await tx.delete(`tag:${uid}`);
      await tx.put(`tagcount:${uid}`, tag.count);
      await this.d.audit(tx, { type: "tag", text: `Removed the card “${tag.name}”`, ref: tag.grant });
    });
  }

  /**
   * Somebody's phone read a card. The link proves the card's chip made it since the last one that counted, and it
   * counts once. With `live` the card is then asked to answer something new, which a link read earlier can't.
   */
  async tapped({ tap, challenge, live }: { tap: unknown; challenge?: Challenge; live?: boolean }): Promise<TagStep<TapProof>> {
    if (typeof tap !== "string" || !TAP.test(tap)) throw new OkayedError(400, "that isn't a card's link");
    const root = await this.d.store.get<string>("tags:root");
    // One answer for every way it can be wrong, so a guess learns nothing.
    const unknown = () => new OkayedError(404, "this okayed doesn't know that card");
    if (!root) throw unknown();
    let tapped: Tapped;
    try {
      tapped = whoTapped(tap, hideKey(hexToBytes(root)));
    } catch {
      throw unknown();
    }
    const uid = bytesToHex(tapped.uid);
    if (!checkTap(tap, tapped, cardKeys(hexToBytes(root), tapped.uid).link)) throw unknown();
    const about = await this.d.store.transaction(async (tx) => {
      const tag = await tx.get<TagRecord>(`tag:${uid}`);
      if (!tag) throw unknown();
      if (tapped.count <= tag.count) throw new OkayedError(409, "this tap was already used. Tap the card again");
      if (challenge && tag.show !== "all") throw new OkayedError(409, "this card shows only part of its permission, and can't answer a code");
      const missed = tapped.count - tag.count - 1;
      const grant = await this.d.grant(tag.grant, tx);
      tag.count = tapped.count;
      tag.tappedAt = this.d.clock.now();
      await tx.put(`tag:${uid}`, tag);
      await this.d.audit(tx, { type: "tap", text: `The card “${tag.name}” was tapped: ${grant?.sentence ?? "a permission that's gone"}${missed ? ` (read ${missed} more ${missed === 1 ? "time" : "times"} before that without asking okayed)` : ""}`, ref: tag.grant });
      return { do: "tap" as const, uid, ...(challenge ? { challenge } : {}) };
    });
    return live ? (this.start(about) as Promise<TagStep<TapProof>>) : { proof: await this.proof(about), live: false };
  }

  /** What the card said to the last command, and what to say to it next. `kind` keeps a reader out of its owner's talks. */
  async next(kind: "add" | "tap", talk: string, heard: unknown): Promise<TagStep<{ tag: TagRecord } | TapProof>> {
    if (typeof heard !== "string" || !/^(?:[0-9a-f]{2}){2,258}$/.test(heard)) throw new OkayedError(400, "a card's answer is hex");
    const t = await this.d.store.transaction(async (tx) => {
      const t = await tx.get<TalkRecord>(`tagtalk:${talk}`);
      if (!t || t.about.do !== kind || this.d.clock.now() >= t.until) throw new OkayedError(404, "that took too long. Hold the card there again");
      t.heard.push(heard);
      await tx.put(`tagtalk:${talk}`, t);
      return t;
    });
    return this.go(talk, t);
  }

  private async start(about: TalkRecord["about"]): Promise<TagStep<{ tag: TagRecord } | TapProof>> {
    const talk = this.d.random.hex(16);
    const now = this.d.clock.now();
    const t: TalkRecord = { about, seed: this.d.random.hex(32), heard: [], until: now + PATIENCE };
    const root = this.d.random.hex(32);
    await this.d.store.transaction(async (tx) => {
      for (const [key, old] of await tx.list<TalkRecord>("tagtalk:")) if (now >= old.until) await tx.delete(key);
      if (about.do === "add" && !(await tx.get<string>("tags:root"))) await tx.put("tags:root", root);
      await tx.put(`tagtalk:${talk}`, t);
    });
    return this.go(talk, t);
  }

  private async go(talk: string, { about, seed, heard }: TalkRecord): Promise<TagStep<{ tag: TagRecord } | TapProof>> {
    const uid = hexToBytes(about.uid);
    const keys = cardKeys(hexToBytes((await this.d.store.get<string>("tags:root"))!), uid);
    let step: { send: Uint8Array } | { done: Uint8Array | boolean };
    try {
      step = about.do === "add" ? resume((random) => setUp({ uid, keys, page: about.page }, random), { seed, heard }) : resume((random) => isThere(keys.link, random), { seed, heard });
    } catch (e) {
      await this.d.store.transaction((tx) => tx.delete(`tagtalk:${talk}`));
      throw new OkayedError(409, e instanceof ChipError ? e.message : "the card's answer made no sense");
    }
    if ("send" in step) return { talk, send: bytesToHex(step.send) };
    // Whoever takes the talk away gets what it came to, so an answer sent twice at once counts once.
    await this.d.store.transaction(async (tx) => {
      if (!(await tx.get(`tagtalk:${talk}`))) throw new OkayedError(404, "that was already finished");
      await tx.delete(`tagtalk:${talk}`);
    });
    if (about.do === "tap") {
      if (!step.done) throw new OkayedError(403, "that isn't the card its link says it is");
      return { proof: await this.proof(about), live: true };
    }
    return this.d.store.transaction(async (tx) => {
      // A card added again keeps its count: links it gave before are still used ones.
      const kept = await tx.get<number>(`tagcount:${about.uid}`);
      const tag: TagRecord = { uid: about.uid, name: about.name, grant: about.grant, show: about.show, addedAt: this.d.clock.now(), count: (await tx.get<TagRecord>(`tag:${about.uid}`))?.count ?? kept ?? 0 };
      await tx.put(`tag:${about.uid}`, tag);
      await this.d.audit(tx, { type: "tag", text: `Set up the card “${tag.name}” for: ${(await this.d.grant(tag.grant, tx))?.sentence ?? ""}`, ref: tag.grant });
      return { tag };
    });
  }

  private async proof({ uid, challenge }: { uid: string; challenge?: Challenge }): Promise<string> {
    const tag = await this.d.store.get<TagRecord>(`tag:${uid}`);
    const grant = tag && (await this.d.grant(tag.grant));
    if (!tag || !grant) throw new OkayedError(404, "this card doesn't stand for anything any more");
    if (tag.show !== "all") {
      const { status, shown } = await this.d.facts(tag.grant, tag.show);
      return toB64(factsOf(status, shown));
    }
    const status = await this.d.stamp(tag.grant, challenge);
    try {
      return toB64(challenge ? answerOf(status, grant.event) : grantProof(grant.event, status));
    } catch {
      throw new OkayedError(422, "this permission is too long to show whole. Have the card show part of it");
    }
  }
}
