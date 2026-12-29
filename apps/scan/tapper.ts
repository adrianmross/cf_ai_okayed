import { factsOf, factStatus, saltFacts, showFacts, statusEvent, toB64 } from "@okayed/grant";
import { cardKeys, checkTap, resume, setUp, tapIn, whoTapped, type CardKeys, type Tapped } from "@okayed/tap";
import { PretendCard } from "@okayed/tap/pretend";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";
import { KEY, PERMISSIONS } from "./src/data.ts";

// Stands in for the okayed that would know the cards (packages/core/src/tags.ts), for trying a tap. Its secret is
// written here and it forgets the counts when it stops, so it's for a trial and nothing else.
//
// It takes three: a pretend card it keeps itself; a real NTAG 424 DNA whose keys are still the factory's zeros, with
// the link written by any app that can turn on its signing; and a plain sticker, which it says can be copied.

const ROOT = sha256(utf8ToBytes("okayed trial cards, not a secret"));
const FACTORY: CardKeys = { master: new Uint8Array(16), link: new Uint8Array(16), hide: new Uint8Array(16) };
const PAGE = "https://okayed.example/";
/** How long a screen waits for a tap before it asks again, in milliseconds. */
const WAIT = 25_000;

const pretend = new PretendCard(Uint8Array.of(4, 1, 2, 3, 4, 5, 6));
const pretendKeys = cardKeys(ROOT, pretend.uid);
for (const heard: string[] = []; ; ) {
  const step = resume((random) => setUp({ uid: pretend.uid, keys: pretendKeys, page: PAGE }, random), { seed: "11".repeat(32), heard });
  if ("done" in step) break;
  heard.push(bytesToHex(pretend.send(step.send)));
}

const counts = new Map<string, number>();
/** Which card made this link, when one did and it's new. */
function chipOf(tap: string): Tapped {
  for (const keysOf of [(uid: Uint8Array) => cardKeys(ROOT, uid), () => FACTORY]) {
    let tapped: Tapped;
    try {
      tapped = whoTapped(tap, keysOf(pretend.uid).hide);
    } catch {
      continue;
    }
    if (!checkTap(tap, tapped, keysOf(tapped.uid).link)) continue;
    const uid = bytesToHex(tapped.uid);
    if (tapped.count <= (counts.get(uid) ?? -1)) throw new Error("This tap was already used. A copy looks like this");
    counts.set(uid, tapped.count);
    return tapped;
  }
  throw new Error("No card here made this link");
}

/** What a card shows: what it's for, where, how risky and until when, signed just now. */
function proofOf(which: number): string {
  const { grant } = PERMISSIONS[which % PERMISSIONS.length]!;
  const salted = saltFacts(grant);
  const status = statusEvent(factStatus({ v: 0, grant: grant.id, status: "active", used: 1, at: Math.floor(Date.now() / 1000) }, salted), KEY);
  return toB64(factsOf(status, showFacts(salted, ["act", "res", "risk", "exp"])));
}

function tapping() {
  let n = 0;
  let last: object = {};
  const watching = new Set<() => void>();
  return async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const url = new URL(req.url ?? "/", "http://here");
    const answer = (code: number, body: object) => void res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify(body));
    if (req.method === "POST" && url.pathname === "/tap/pretend") return answer(200, { tap: tapIn(pretend.tap()) });
    if (req.method === "GET" && url.pathname === "/tap/next") {
      const after = Number(url.searchParams.get("after"));
      // A screen that has just opened is told where things are, not what was tapped before it came.
      if (after < 0 || after > n) return answer(200, { n });
      if (after === n) {
        await new Promise<void>((go) => {
          const done = () => (clearTimeout(timer), watching.delete(done), go());
          const timer = setTimeout(done, WAIT);
          watching.add(done);
          res.once("close", done);
        });
      }
      return res.destroyed ? undefined : answer(200, n > after ? { ...last, n } : { n });
    }
    if (req.method !== "POST" || url.pathname !== "/tap") return next();
    let body = "";
    for await (const some of req) if ((body += some).length > 500) return answer(413, { error: "Too long" });
    let code = 200;
    try {
      const asked = JSON.parse(body) as { tap?: unknown; sticker?: unknown };
      if (typeof asked.sticker === "number" && Number.isInteger(asked.sticker) && asked.sticker >= 0) last = { proof: proofOf(asked.sticker), copyable: true };
      else {
        chipOf(String(asked.tap));
        last = { proof: proofOf(0) };
      }
    } catch (e) {
      code = 409;
      last = { error: e instanceof Error ? e.message : "It couldn't be checked" };
    }
    n++;
    for (const go of watching) go();
    answer(code, last);
  };
}

export const tapper = (): Plugin => ({
  name: "okayed-tapper",
  configureServer: (server) => void server.middlewares.use(tapping()),
  configurePreviewServer: (server) => void server.middlewares.use(tapping()),
});
