// Two browsers connect with nothing but two seals between them, and a whole proof goes across.
//
//   node scripts/e2e-link.ts            two browsers on this machine
//   sudo node scripts/e2e-link.ts --apart   each on a network of its own, joined by one cable and no internet (Linux)
//
// Each seal is drawn by one browser, photographed as a screenshot, and read by okayed's reader before the other browser
// gets its bytes. It's Chromium on both ends: not Safari, not a phone, and not real Wi-Fi.
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Page } from "playwright";
import { proofSvg } from "../packages/assets/src/proof.ts";
import { alsoSign, buildGrant, checkRest, fromB64, grantEvent, grantProof, hexToBytes, holderOf, packRest, publicKeyOf, signedOf, statusEvent, withAlso } from "../packages/grant/src/index.ts";
import "../packages/grant/src/pq.ts";
import { Scanner } from "../packages/weave/src/index.ts";

const apart = process.argv.includes("--apart");
let failed = false;
const check = (cond: unknown, what: string) => {
  console.log(`${cond ? "✓" : "✗"} ${what}`);
  if (!cond) failed = true;
};

const { rolldown } = createRequire(realpathSync(new URL("../apps/scan/node_modules/vite/package.json", import.meta.url)))("rolldown") as typeof import("rolldown");
const bundle = await rolldown({ input: new URL("../packages/link/src/index.ts", import.meta.url).pathname });
const code = (await bundle.generate({ format: "iife", name: "link" })).output[0].code;

const sh = (...args: string[]) => execFileSync(args[0]!, args.slice(1), { stdio: ["ignore", "ignore", "inherit"] });
const NETS = ["okayed-a", "okayed-b"];
if (apart) {
  process.on("exit", () => NETS.forEach((n) => sh("ip", "netns", "del", n)));
  NETS.forEach((n) => sh("ip", "netns", "add", n));
  sh("ip", "link", "add", "oka", "netns", NETS[0]!, "type", "veth", "peer", "name", "okb", "netns", NETS[1]!);
  NETS.forEach((n, i) => {
    const dev = i ? "okb" : "oka";
    sh("ip", "-n", n, "addr", "add", `10.77.0.${i + 1}/24`, "dev", dev);
    sh("ip", "-n", n, "link", "set", dev, "up");
    sh("ip", "-n", n, "link", "set", "lo", "up");
    // A phone on Wi-Fi with no internet still has a route out. Browsers find their own address by it.
    sh("ip", "-n", n, "route", "add", "default", "via", `10.77.0.${2 - i}`);
  });
}

const dir = mkdtempSync(join(tmpdir(), "okayed-link-"));
async function device(i: number, camera: boolean): Promise<Page> {
  let executablePath: string | undefined;
  if (apart) {
    executablePath = join(dir, `browser-${i}`);
    writeFileSync(executablePath, `#!/bin/sh\nexec ip netns exec ${NETS[i]} "${chromium.executablePath()}" "$@"\n`);
    chmodSync(executablePath, 0o755);
  }
  const browser = await chromium.launch({ ...(executablePath ? { executablePath } : {}), args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", ...(apart ? ["--no-sandbox"] : [])] });
  const context = await browser.newContext({ ...(camera ? { permissions: ["camera"] } : {}) });
  // Answered here and never fetched, so a browser with no network has the page too.
  await context.route("https://okayed.example/**", (r) => r.fulfill({ contentType: "text/html", body: `<!doctype html><script>${code.replaceAll("</script", "<\\/script")}</script>` }));
  const page = await context.newPage();
  page.on("pageerror", (e) => console.log(`  page ${i}: ${e.message}`));
  await page.goto("https://okayed.example/");
  if (camera) await page.evaluate(async () => void (globalThis as any).stream ?? ((globalThis as any).stream = await navigator.mediaDevices.getUserMedia({ video: true })));
  return page;
}

/** One device's seal on its screen, as the other's camera would read it. */
async function seen(page: Page, bytes: Uint8Array): Promise<Uint8Array> {
  const shown = await page.context().newPage();
  await shown.setContent(`<body style="margin:0;background:#f4f5f8;display:grid;place-items:center;height:100vh"><div style="width:460px;transform:perspective(900px) rotateX(18deg) rotateZ(25deg)">${proofSvg({ act: "", res: [], bytes, plain: true })}</div>`);
  const shot = (await shown.screenshot()).toString("base64");
  const picture = await shown.evaluate(async (b64) => {
    const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
    const ctx = new OffscreenCanvas(img.width, img.height).getContext("2d")!;
    ctx.drawImage(img, 0, 0);
    let s = "";
    for (const b of ctx.getImageData(0, 0, img.width, img.height).data) s += String.fromCharCode(b);
    return { width: img.width, height: img.height, data: btoa(s) };
  }, shot);
  await shown.close();
  const read = new Scanner().see({ ...picture, data: new Uint8ClampedArray(Buffer.from(picture.data, "base64")) });
  if (!read?.message) throw new Error("the seal couldn't be read");
  return read.message;
}

// A permission approved in an app on the holder's device, with a phone's hardware key and a post-quantum one beside.
const now = Math.floor(Date.now() / 1000);
const key = hexToBytes("5e".repeat(32));
const app = hexToBytes("42".repeat(32));
const issuer = publicKeyOf(key);
const draft = { aud: "agent:assistant", act: "github.pr.merge", res: ["github:example/app/pull/182@3f9a1c2e4b5d6f708192a3b4c5d6e7f801234567"], when: [], nbf: now, exp: now + 900, uses: 1, risk: "high" as const, from: { utterance: "merge 182", request: null } };
const grant = buildGrant(draft, issuer, { method: "approver", at: now, proof: { approver: publicKeyOf(app), event: {} } } as never, "b3a9e0f1c2d34e5f");
const event = grantEvent(grant, key);
const others = [holderOf("p256", new Uint8Array(32).fill(2)), holderOf("falcon-512", new Uint8Array(48).fill(3)), holderOf("ml-dsa-44", new Uint8Array(32).fill(4))];
const status = await withAlso(statusEvent({ v: 0, grant: grant.id, status: "active", used: 0, at: now }, key), others);
const { also } = await alsoSign(event, others);
const rest = packRest({ event, also });
console.log(`the rest is ${rest.length} bytes; the grant alone in a moving seal is ${grantProof(event, signedOf(status).event).length}`);

interface Side { link: any; mine: any; got: any }
for (const camera of [true, false]) {
  console.log(camera ? "\nWith the camera allowed, as a scanner's page has it" : "\nWithout it, when browsers hide their address behind a .local name");
  const [reader, holder] = [await device(0, camera), await device(1, camera)];
  try {
    const a = fromB64(await reader.evaluate(async () => {
      const w = globalThis as unknown as Side;
      w.mine = await w.link.openLink();
      return btoa(String.fromCharCode(...w.mine.seal)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    }));
    const readByHolder = await seen(reader, a);
    check(Buffer.from(readByHolder).equals(Buffer.from(a)), `the reader's seal, ${a.length} bytes, is read off its screen`);
    const b = fromB64(await holder.evaluate(async (seal) => {
      const w = globalThis as unknown as Side;
      w.mine = await w.link.answerLink(Uint8Array.from(seal));
      return btoa(String.fromCharCode(...w.mine.seal)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    }, [...readByHolder]));
    const readByReader = await seen(holder, b);
    check(Buffer.from(readByReader).equals(Buffer.from(b)), `the holder's seal, ${b.length} bytes, is read off its screen`);
    const t = Date.now();
    const gives = holder.evaluate(async ({ rest, status, app }) => {
      const w = globalThis as unknown as Side;
      let asked = "";
      await w.link.hand(await w.mine.link, { rest: Uint8Array.from(rest), status, approver: Uint8Array.from(app) }, (who: string) => ((asked = who), true));
      return asked;
    }, { rest: [...rest], status, app: [...app] });
    const got = await reader.evaluate(async (seal) => {
      const w = globalThis as unknown as Side;
      const got = await w.link.take(await w.mine.join(Uint8Array.from(seal)), "Front desk");
      return { rest: [...got.rest], status: got.status, present: got.present };
    }, [...readByReader]);
    const took = Date.now() - t;
    check((await gives) === "Front desk", "the holder's device showed who was asking");
    const c = checkRest({ rest: Uint8Array.from(got.rest as number[]), status: got.status }, { now, trusted: [issuer], keys: also, need: "all" });
    check(c.ok && c.known && c.now.good && c.also.algs.length === 4, `the whole permission came over and checks, with ${c.ok ? c.also.algs.join(", ") : c.reason}`);
    check(got.present === publicKeyOf(app), "the device that approved it signed for this link");
    console.log(`  connected and handed over in ${took} ms`);
  } catch (e) {
    check(false, e instanceof Error ? e.message.split("\n")[0]! : String(e));
  }
  await Promise.all([reader, holder].map((p) => p.context().browser()!.close()));
}
process.exit(failed ? 1 : 0);
