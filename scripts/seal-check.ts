// Draws proof seals in a real browser, as a camera might catch them on a screen: small, turned, tipped back, out of
// focus, on light and dark pages with other things round them. Then reads each one back and checks the proof in it.
//
//   node scripts/seal-check.ts [folder for the pictures]
//
// The reader's own tests draw their pictures themselves (packages/weave/test/camera.ts). This is the other half: the
// SVG that ProofSeal and proofArt make, drawn by Chromium. It is still not a phone's camera.
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";
import { proofSvg, type ProofArt } from "../packages/assets/src/proof.ts";
import { buildGrant, checkProof, grantEvent, grantProof, hexToBytes, markOf, publicKeyOf, stampOf, statusEvent } from "../packages/grant/src/index.ts";
import { Scanner, type Picture } from "../packages/weave/src/index.ts";

const out = process.argv[2];
if (out) mkdirSync(out, { recursive: true });

// A grant signed with a key anyone can read here: it proves nothing outside this script.
const key = hexToBytes("5e".repeat(32));
const issuer = publicKeyOf(key);
const now = 1766900000;
const grant = buildGrant(
  { aud: "agent:assistant", act: "github.pr.merge", res: ["github:example/app/pull/182@3f9a1c2e4b5d6f708192a3b4c5d6e7f801234567"], when: [{ c: "checks.pass" }], nbf: now - 40, exp: now + 860, uses: 2, risk: "high", from: { utterance: "merge 182 once the checks pass", request: "r_7d1e2f3a4b5c6d7e" } },
  issuer,
  { method: "web-click", at: now - 42 },
  "b3a9e0f1c2d34e5f",
);
const event = grantEvent(grant, key);
const status = statusEvent({ v: 0, grant: grant.id, status: "active", used: 1, at: now - 3 }, key);
const of = { act: grant.act, res: grant.res, risk: grant.risk };

interface Scene {
  name: string;
  seal: ProofArt;
  /** Pixels across on the page, and how the page shows it. */
  size: number;
  css?: string;
  page?: string;
  /** For a seal that moves: seconds between the camera's looks. */
  every?: number;
}

const tip = (x: number, y: number, z: number, blur = 0) => `transform: perspective(900px) rotateX(${x}deg) rotateY(${y}deg) rotateZ(${z}deg);${blur ? ` filter: blur(${blur}px);` : ""}`;
const scenes: Scene[] = [
  { name: "mark", seal: { ...of, bytes: markOf(grant) }, size: 300 },
  { name: "mark-small", seal: { ...of, bytes: markOf(grant) }, size: 200 },
  { name: "mark-tipped", seal: { ...of, bytes: markOf(grant) }, size: 340, css: tip(38, -14, 25, 0.6) },
  { name: "mark-dark-page", seal: { ...of, bytes: markOf(grant) }, size: 280, css: tip(-20, 24, 200, 0.8), page: "#0e1118" },
  { name: "mark-ink", seal: { ...of, bytes: markOf(grant), ink: "#1b2030" }, size: 300, css: tip(15, 20, 70) },
  { name: "mark-ink-on-dark", seal: { ...of, bytes: markOf(grant), ink: "#dfe6ff" }, size: 300, css: tip(25, -10, 120, 0.5), page: "#0e1118" },
  { name: "mark-revoked", seal: { ...of, bytes: markOf(grant), status: "revoked" }, size: 300, css: tip(0, 30, -40) },
  { name: "mark-heavy-dashed", seal: { ...of, bytes: markOf(grant), weight: 1.4, dash: [5, 2.2], tones: ["#1fb5a6", "#0a6f78"] }, size: 320, css: tip(20, 10, 10, 0.5) },
  { name: "mark-own-colours", seal: { ...of, bytes: markOf(grant), tones: ["#ffd166", "#f4a01c"], cut: "flower" }, size: 300, css: tip(-25, -20, 300, 0.7) },
  { name: "stamp", seal: { ...of, bytes: stampOf(status) }, size: 420 },
  { name: "stamp-tipped", seal: { ...of, bytes: stampOf(status) }, size: 460, css: tip(30, 18, 140, 0.7) },
  { name: "stamp-out-of-focus", seal: { ...of, bytes: stampOf(status) }, size: 560, css: tip(10, -8, 33, 1.5), page: "#0e1118" },
  { name: "grant-moving", seal: { ...of, bytes: grantProof(event, status) }, size: 320, css: tip(22, -12, 15, 0.5), every: 0.085 },
  { name: "grant-moving-larger", seal: { ...of, bytes: grantProof(event, status), size: "even" }, size: 460, css: tip(-15, 20, 80, 0.6), every: 0.11, page: "#0e1118" },
];

const pageOf = (s: Scene, at: number) => `<!doctype html><body style="margin:0;background:${s.page ?? "#f4f5f8"};color:${s.page ? "#c9d1e4" : "#2a3142"};font:15px/1.4 system-ui;height:100vh;overflow:hidden">
  <div style="position:absolute;left:36px;top:30px;width:230px"><b style="font-size:22px">Merge pull request 182</b><br>Allowed twice, for fifteen minutes, once the checks pass.</div>
  <div style="position:absolute;right:40px;bottom:36px;width:120px;height:120px;border-radius:50%;border:10px solid #8aa0ff;box-shadow:0 0 0 14px #8aa0ff33"></div>
  <div style="position:absolute;left:0;right:0;top:0;bottom:0;display:grid;place-items:center"><div style="width:${s.size}px;height:${s.size}px;${s.css ?? ""}">${proofSvg({ ...s.seal, at }, s.name).replace('width="408" height="408"', 'width="100%" height="100%"')}</div></div>
</body>`;

const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
const page = await browser.newPage({ viewport: { width: 900, height: 720 }, deviceScaleFactor: 1 });
const reader = await browser.newPage();

/** The page as a camera's picture: a screenshot, opened again in the browser for its pixels. */
async function look(): Promise<{ picture: Picture; png: Buffer }> {
  const png = await page.screenshot({ type: "png" });
  const raw = await reader.evaluate(async (b64) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(bitmap, 0, 0);
    const data = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data;
    let s = "";
    for (let i = 0; i < data.length; i += 0x8000) s += String.fromCharCode(...data.subarray(i, i + 0x8000));
    return { width: bitmap.width, height: bitmap.height, data: btoa(s) };
  }, png.toString("base64"));
  return { picture: { width: raw.width, height: raw.height, data: Uint8Array.from(atob(raw.data), (c) => c.charCodeAt(0)) }, png };
}

let failed = 0;
for (const scene of scenes) {
  const scanner = new Scanner();
  let message: Uint8Array | undefined;
  let looks = 0;
  let spent = 0;
  for (let at = 0.03; !message && looks < 60; at += scene.every ?? 1) {
    await page.setContent(pageOf(scene, at));
    const { picture, png } = await look();
    if (out && looks === 0) writeFileSync(`${out}/${scene.name}.png`, png);
    const from = performance.now();
    message = scanner.see(picture).message;
    spent += performance.now() - from;
    looks++;
    if (!scene.every && looks >= 3) break;
  }
  const check = message ? checkProof(message, { now, trusted: [issuer], held: [event] }) : undefined;
  const good = check?.ok && check.found && check.known && check.grant.id === grant.id && (check.kind === "mark" ? check.now.good === undefined : check.now.good === true);
  if (!good) failed++;
  console.log(`${good ? "read  " : "MISSED"} ${scene.name.padEnd(22)} ${String(scene.seal.bytes.length).padStart(4)} bytes, ${looks} look${looks > 1 ? "s" : ""}, ${Math.round(spent / looks)} ms each${check?.ok && check.found ? `, ${check.kind}: ${check.now.good === true ? `good, ${check.now.left} left` : check.now.good === false ? check.now.reason : "nobody has said"}` : ""}`);
}
await browser.close();
if (failed) {
  console.error(`${failed} of ${scenes.length} not read`);
  process.exit(1);
}
console.log(`all ${scenes.length} read and checked`);
