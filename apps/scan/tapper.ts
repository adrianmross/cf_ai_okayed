import { sha256 } from "@noble/hashes/sha2.js";
import { cryptoRandom, MemoryStore, OkayedError, Tags, type TagStep, type TapProof } from "@okayed/core";
import { factsOf, factStatus, saltFacts, showFacts, statusEvent, toB64, type FactName } from "@okayed/grant";
import { tapIn } from "@okayed/tap";
import { PretendCard } from "@okayed/tap/pretend";
import { bytesToHex, hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";
import { KEY, PERMISSIONS } from "./src/data.ts";

// okayed's own cards (packages/core/src/tags.ts) with this site's permissions behind them, for trying a tap: with a
// card made of software, a plain sticker, or a real one that the iPhone app sets up here.
//
// The secret its cards' keys come from is written here, so anyone can copy one, and it takes a new card from anyone
// who can open the site. It forgets its cards when it stops; set one up again and it's the same card as before.

const SECRET = bytesToHex(sha256(utf8ToBytes("okayed trial cards, not a secret")));
/** How long a screen waits for a tap before it asks again, in milliseconds. */
const WAIT = 25_000;

const now = () => Math.floor(Date.now() / 1000);
const permission = (id: string) => PERMISSIONS.find((p) => p.grant.id === id);

function factsFor(id: string, show: readonly string[]) {
  const { grant } = permission(id)!;
  const salted = saltFacts(grant);
  return { status: statusEvent(factStatus({ v: 0, grant: id, status: "active", used: 1, at: now() }, salted), KEY), shown: showFacts(salted, show as FactName[]) };
}

async function trial() {
  const store = new MemoryStore();
  await store.put("tags:root", SECRET);
  const tags = new Tags({
    store,
    clock: { now },
    random: cryptoRandom,
    stamp: async (id) => statusEvent({ v: 0, grant: id, status: "active", used: 1, at: now() }, KEY),
    facts: async (id, show) => factsFor(id, show),
    grant: async (id) => {
      const p = permission(id);
      return p && { event: p.event, sentence: p.title };
    },
    audit: async () => {},
  });
  const card = new PretendCard(Uint8Array.of(4, 1, 2, 3, 4, 5, 6));
  let step: TagStep<object> = await tags.add(PERMISSIONS[0]!.grant.id, { uid: bytesToHex(card.uid), page: "https://okayed.example/" });
  while ("send" in step) step = await tags.next("add", step.talk, bytesToHex(card.send(hexToBytes(step.send))));
  return { tags, card };
}

function tapping() {
  const ready = trial();
  let n = 0;
  let last: object = {};
  const watching = new Set<() => void>();
  /** Puts what a tap came to on every screen that's waiting for one. */
  const tell = (came: object) => {
    last = came;
    n++;
    for (const go of watching) go();
  };
  const watch = async (after: number, res: ServerResponse) => {
    // A screen that has just opened is told where things are, not what was tapped before it came.
    if (!(after >= 0 && after <= n)) return { n };
    if (after === n) {
      await new Promise<void>((go) => {
        const done = () => (clearTimeout(timer), watching.delete(done), go());
        const timer = setTimeout(done, WAIT);
        watching.add(done);
        res.once("close", done);
      });
    }
    return n > after ? { ...last, n } : { n };
  };
  const tapped = async (make: () => Promise<TagStep<TapProof>>) => {
    try {
      const step = await make();
      if ("proof" in step) tell(step);
      return step;
    } catch (e) {
      if (e instanceof OkayedError) tell({ error: e.message });
      throw e;
    }
  };

  return async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const url = new URL(req.url ?? "/", "http://here");
    const path = `${req.method} ${url.pathname}`;
    const answer = (code: number, body: object) => void res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify(body));
    if (path === "GET /tap/next") {
      const came = await watch(Number(url.searchParams.get("after") ?? -1), res);
      return res.destroyed ? undefined : answer(200, came);
    }
    const talk = /^POST \/(tap|tags)\/([0-9a-f]{32})$/.exec(path);
    if (!talk && !["POST /tap", "POST /tap/pretend", "POST /tags"].includes(path)) return next();
    let text = "";
    for await (const some of req) if ((text += some).length > 1000) return answer(413, { error: "Too long" });
    try {
      const { tags, card } = await ready;
      if (path === "POST /tap/pretend") return answer(200, { tap: tapIn(card.tap()) });
      const b = (text ? JSON.parse(text) : {}) as Record<string, unknown>;
      if (talk?.[1] === "tags") return answer(200, await tags.next("add", talk[2]!, b.heard));
      if (talk) return answer(200, await tapped(() => tags.next("tap", talk[2]!, b.heard) as Promise<TagStep<TapProof>>));
      if (path === "POST /tags") return answer(201, await tags.add((PERMISSIONS[Number(b.which) || 0] ?? PERMISSIONS[0]!).grant.id, { uid: b.uid, page: b.page }));
      if (typeof b.sticker === "number") {
        const { status, shown } = factsFor((PERMISSIONS[b.sticker] ?? PERMISSIONS[0]!).grant.id, ["act", "res", "risk", "exp"]);
        const came = { proof: toB64(factsOf(status, shown)), copyable: true };
        tell(came);
        return answer(200, came);
      }
      return answer(200, await tapped(() => tags.tapped({ tap: b.tap, live: b.live === true })));
    } catch (e) {
      const code = e instanceof OkayedError ? e.status : 400;
      return answer(code, { error: e instanceof OkayedError ? `${e.message[0]!.toUpperCase()}${e.message.slice(1)}` : "It couldn't be checked" });
    }
  };
}

export const tapper = (): Plugin => ({
  name: "okayed-tapper",
  configureServer: (server) => void server.middlewares.use(tapping()),
  configurePreviewServer: (server) => void server.middlewares.use(tapping()),
});
