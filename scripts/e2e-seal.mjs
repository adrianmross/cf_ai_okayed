// A permission's seal in the real app, checked by the app's own camera: node scripts/e2e-seal.mjs [web-url]
// Needs the Worker (wrangler dev --env local) serving the built web app.
//
// Two browser windows stand in for two devices signed in to one okayed. One shows a permission's seal. The other
// checks it: its camera is a canvas that's shown pictures of the first one's screen. For one check Chromium's own
// stand-in camera plays a recording of that screen instead, so getUserMedia is the real one. It's still not a phone.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";

const WEB = process.argv[2] ?? "http://localhost:8787";
const SHA = "3f9a1c2e4b5d6f708192a3b4c5d6e7f801234567";
let failed = false;
const check = (cond, what) => {
  console.log(`${cond ? "✓" : "✗"} ${what}`);
  if (!cond) failed = true;
};

async function call(method, path, token, body) {
  const r = await fetch(WEB + path, { method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const json = await r.json();
  if (!r.ok) throw new Error(`${method} ${path} → ${r.status} ${JSON.stringify(json)}`);
  return json;
}

// One person, one agent, and a merge they allowed twice.
const { userId, ownerToken } = await call("POST", "/api/users");
const u = `/api/u/${userId}`;
const { token: agentToken } = await call("POST", `${u}/agents`, ownerToken, { name: "assistant" });
await call("PUT", `${u}/policy`, ownerToken, { rules: [] });
const asked = await call("POST", `${u}/requests`, agentToken, { act: "github.pr.merge", res: [`github:adrianmross/okayed/pull/182@${SHA}`], why: "reviewed, CI green" });
const card = await call("POST", `${u}/chat`, ownerToken, { text: "I approve merging #182" });
await call("POST", `${u}/cards/${card.id}/confirm`, ownerToken);
const granted = await call("GET", `${u}/requests/${asked.request.id}?wait=15`, agentToken);
check(granted.status === "granted", "a permission to show");

/** A camera that sees whatever picture it's shown, a little different every frame as a real one is. */
const camera = () => {
  const canvas = document.createElement("canvas");
  canvas.width = 1280;
  canvas.height = 720;
  const ctx = canvas.getContext("2d");
  let img;
  let n = 0;
  const draw = () => {
    ctx.fillStyle = "#6f747c";
    ctx.fillRect(0, 0, 1280, 720);
    if (img) {
      const by = Math.min(1280 / img.width, 720 / img.height);
      ctx.drawImage(img, (1280 - img.width * by) / 2, (720 - img.height * by) / 2, img.width * by, img.height * by);
    }
    ctx.fillStyle = `rgb(${n++ % 255} 0 0)`;
    ctx.fillRect(0, 0, 2, 2);
    requestAnimationFrame(draw);
  };
  draw();
  window.__hide = () => (img = undefined);
  window.__show = (url) =>
    new Promise((done) => {
      const next = new Image();
      next.onload = () => ((img = next), done());
      next.src = url;
    });
  navigator.mediaDevices.getUserMedia = async () => canvas.captureStream(30);
};

const session = ([key, value]) => localStorage.setItem(key, value);
const signedIn = ["okayed.session.v0", JSON.stringify({ api: WEB, userId, ownerToken })];

async function device(browser, withCamera, sharp = 1) {
  const ctx = await browser.newContext({ viewport: { width: 1180, height: 900 }, deviceScaleFactor: sharp });
  await ctx.addInitScript(session, signedIn);
  if (withCamera) await ctx.addInitScript(camera);
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(`${WEB}/activity`);
  return { page, errors };
}

const browser = await chromium.launch();
// The holder's screen is a sharp one, as a phone's or a laptop's is: two pixels to each of the page's.
const holder = await device(browser, true, 2);
const reader = await device(browser, true);
const sheet = (d) => d.page.locator('[data-slot="sheet-content"]');

// The holder opens the permission's signed record, where its seal is.
await holder.page.click('button[role="tab"]:has-text("Permissions")');
await holder.page.click('button:has-text("Signed record")');
const seal = sheet(holder).locator(".okayed-seal").first();
await seal.waitFor({ timeout: 15000 });
const lines = () => seal.locator("svg path").nth(1).getAttribute("d");

/** The holder's screen round its seal, as the other device's camera would have it. */
async function picture(type = "png") {
  const box = await seal.boundingBox();
  const shot = await holder.page.screenshot({ type, ...(type === "jpeg" ? { quality: 92 } : {}), clip: { x: box.x - 40, y: box.y - 40, width: box.width + 80, height: box.height + 80 } });
  return { shot, url: `data:image/${type};base64,${shot.toString("base64")}` };
}

/** What a reader says about the seal it read, once its lines have run into the answer and the words have come up. */
async function wordsOf(page) {
  const words = page.locator('[data-slot="sheet-content"] [role="status"]');
  await page.waitForFunction((el) => el.querySelector("li"), await words.elementHandle(), { timeout: 5000 }).catch(() => {});
  return (await words.innerText()).replace(/\s+/g, " ");
}

/** Holds the holder's seal up to the reader's camera until the reader has made something of it. */
async function show(seconds = 25) {
  const until = Date.now() + seconds * 1000;
  const done = sheet(reader).getByRole("button", { name: "Check another" });
  while (Date.now() < until) {
    await reader.page.evaluate((url) => window.__show(url), (await picture()).url);
    if (await done.isVisible()) return wordsOf(reader.page);
    await reader.page.waitForTimeout(60);
  }
  return "";
}

async function holds(name) {
  const before = await lines();
  await sheet(holder).getByRole("radio", { name, exact: true }).click();
  await holder.page.waitForFunction(([el, was]) => el.getAttribute("d") !== was, [await seal.locator("svg path").nth(1).elementHandle(), before], { timeout: 10000 });
}

/** The reader's camera is turned away, and it's ready for the next seal. */
async function again() {
  await reader.page.evaluate(() => window.__hide());
  await sheet(reader).getByRole("button", { name: "Check another" }).click();
}

await reader.page.click('button:has-text("Check a seal")');
await sheet(reader).locator("video").waitFor({ timeout: 15000 });

let said = await show();
check(/Merge PR #182/.test(said) && /Signed by your okayed/.test(said) && /A mark doesn't say/.test(said), "a mark names the permission, and says nothing about whether it's still good");

await again();
await holds("Stamp");
said = await show();
check(/Merge PR #182/.test(said) && /Still good, with 1 use left/.test(said), "a stamp shows it's still good, on okayed's fresh signature");

await again();
await holds("Everything");
const from = Date.now();
said = await show(40);
check(/Still good, with 1 use left/.test(said), `the whole signed permission is read from a seal that moves (${((Date.now() - from) / 1000).toFixed(1)} s)`);

// Only what it allows. Where, for whom and until when stay out of the seal.
await again();
await holds("Part");
said = await show(40);
check(/Merge a pull request/.test(said) && /Still good\./.test(said) && /7 other parts kept back/.test(said) && !/adrianmross|182/.test(said), "a seal of one part says what's allowed and keeps the rest back");

// The reader asks first. A stamp, however fresh, is no longer enough.
await again();
await holds("Stamp");
await sheet(reader).getByRole("switch", { name: "Ask first" }).click();
const code = async () => (await sheet(reader).locator("p.font-mono").innerText()).trim();
const first = await code();
check(/^[0-9A-Z]{4} [0-9A-Z]{4}$/.test(first), `the reader shows a challenge (${first})`);
said = await show();
check(/doesn't answer this reader's challenge/.test(said), "a stamp doesn't pass a reader that asked");

// The holder's camera reads the reader's challenge, and its seal becomes the answer.
await again();
await reader.page.waitForFunction((was) => document.querySelector('[data-slot="sheet-content"] p.font-mono')?.textContent.trim() !== was, first);
const second = await code();
const challenge = sheet(reader).locator(".okayed-challenge");
await sheet(holder).getByRole("button", { name: "Scan the reader's challenge" }).click();
await sheet(holder).locator("video").waitFor({ timeout: 15000 });
// The last answer's picture is still fading out over the camera for half a second.
await reader.page.waitForTimeout(800);
const asking = await challenge.boundingBox();
const theirs = await reader.page.screenshot({ clip: { x: asking.x - 30, y: asking.y - 30, width: asking.width + 60, height: asking.height + 60 } });
await holder.page.evaluate((url) => window.__show(url), `data:image/png;base64,${theirs.toString("base64")}`);
await sheet(holder).getByText("Answering").waitFor({ timeout: 20000 });
const answering = (await sheet(holder).innerText()).replace(/\s+/g, " ");
check(answering.includes(`Answering ${second} for ${new URL(WEB).host}`), "the holder's camera reads the challenge, and says who it's answering");
const answer = await picture();
said = await show();
check(/Answered this reader's challenge/.test(said) && /Still good, with 1 use left/.test(said), "its answer passes the reader that asked");

// The same answer, shown to a reader that asked something else: a seal filmed in one place and shown in another.
await again();
await reader.page.waitForFunction((was) => document.querySelector('[data-slot="sheet-content"] p.font-mono')?.textContent.trim() !== was, second);
const third = await code();
await reader.page.evaluate((url) => window.__show(url), answer.url);
await sheet(reader).getByRole("button", { name: "Check another" }).waitFor({ timeout: 20000 });
said = await wordsOf(reader.page);
check(/to another challenge/.test(said), "the same answer doesn't pass a reader that asked something else");

// Typed, for a holder with no camera.
await sheet(holder).getByRole("button", { name: "Done" }).click();
await again();
await reader.page.waitForFunction((was) => document.querySelector('[data-slot="sheet-content"] p.font-mono')?.textContent.trim() !== was, third);
await sheet(holder).getByLabel("Reader's code").fill((await code()).toLowerCase());
await sheet(holder).getByRole("button", { name: "Answer", exact: true }).click();
await sheet(holder).getByText("Answering").waitFor({ timeout: 10000 });
said = await show();
check(/Answered this reader's challenge/.test(said), "a challenge typed in is answered as well");

const audit = (await call("GET", `${u}/state`, ownerToken)).audit.filter((a) => a.type === "answer");
check(audit.length === 2 && audit.every((a) => /^Showed .+ that this is still good/.test(a.text)), "each answer is in the record, with who asked");

// Taken back, its stamp says so.
await sheet(holder).getByRole("button", { name: "Done" }).click();
await again();
await sheet(reader).getByRole("switch", { name: "Ask first" }).click();
await call("POST", `${u}/grants/${JSON.parse(granted.grant.content).id}/revoke`, ownerToken, { reason: "taken back by you" });
await holder.page.waitForTimeout(600);
await holds("Mark");
await holds("Stamp");
said = await show();
check(/No longer good: revoked/.test(said), "once it's taken back, its stamp says so");
check(holder.errors.length === 0 && reader.errors.length === 0, `no page errors${[...holder.errors, ...reader.errors].map((e) => `\n  ${e}`).join("")}`);
await browser.close();

// Once more with Chromium's stand-in camera, which plays a recording: this getUserMedia is the browser's own.
const other = await call("POST", `${u}/requests`, agentToken, { act: "github.pr.merge", res: [`github:adrianmross/okayed/pull/183@${SHA}`], why: "reviewed, CI green" });
await call("POST", `${u}/cards/${(await call("POST", `${u}/chat`, ownerToken, { text: "I approve merging #183" })).id}/confirm`, ownerToken);
await call("GET", `${u}/requests/${other.request.id}?wait=15`, agentToken);
const plain = await chromium.launch();
const shows = await device(plain, false, 2);
await shows.page.click('button[role="tab"]:has-text("Permissions")');
await shows.page.click('button:has-text("Signed record")');
const theirSeal = shows.page.locator('[data-slot="sheet-content"] .okayed-seal').first();
await theirSeal.waitFor({ timeout: 15000 });
const was = await theirSeal.locator("svg path").nth(1).getAttribute("d");
await shows.page.locator('[data-slot="sheet-content"]').getByRole("radio", { name: "Stamp", exact: true }).click();
await shows.page.waitForFunction(([el, d]) => el.getAttribute("d") !== d, [await theirSeal.locator("svg path").nth(1).elementHandle(), was], { timeout: 10000 });
const box = await theirSeal.boundingBox();
const frame = await shows.page.screenshot({ type: "jpeg", quality: 92, clip: { x: box.x - 100, y: box.y - 40, width: box.width + 200, height: box.height + 80 } });
await plain.close();
const recording = join(mkdtempSync(join(tmpdir(), "okayed-seal-")), "seal.mjpeg");
writeFileSync(recording, Buffer.concat(Array.from({ length: 30 }, () => frame)));
const filmed = await chromium.launch({ args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-video-capture=${recording}`] });
const watches = await device(filmed, false);
await watches.page.click('button:has-text("Check a seal")');
const result = watches.page.locator('[data-slot="sheet-content"]');
await result.getByRole("button", { name: "Check another" }).waitFor({ timeout: 30000 }).catch(() => {});
said = await wordsOf(watches.page);
check(/Merge PR #183/.test(said) && /Still good, with 1 use left/.test(said), "the browser's own camera, playing a recording of the seal, reads it too");
check(watches.errors.length === 0, "no page errors with the browser's camera");
await filmed.close();

process.exit(failed ? 1 : 0);
