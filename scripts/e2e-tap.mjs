// A tap on the trial site, in two windows that should both show it: node scripts/e2e-tap.mjs [folder for pictures]
// Build the site first: pnpm --filter @okayed/scan build. The card is software (packages/tap/src/pretend.ts), so it
// says nothing about a real chip, a phone's antenna, or Safari.
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";
import { bytesToHex, hexToBytes } from "../packages/grant/src/index.ts";
import { tapIn } from "../packages/tap/src/index.ts";
import { PretendCard } from "../packages/tap/src/pretend.ts";

const out = process.argv[2];
if (out) mkdirSync(out, { recursive: true });
const PORT = 8798;
const WEB = `http://localhost:${PORT}`;
let failed = false;
const check = (cond, what) => {
  console.log(`${cond ? "✓" : "✗"} ${what}`);
  if (!cond) failed = true;
};
const server = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "preview", "--host", "localhost", "--port", String(PORT)], { cwd: new URL("../apps/scan/", import.meta.url).pathname, stdio: "ignore" });
process.on("exit", () => server.kill());
for (let i = 0; i < 50 && !(await fetch(WEB).then((r) => r.ok, () => false)); i++) await new Promise((r) => setTimeout(r, 100));

const browser = await chromium.launch();
const errors = [];
const open = async (name, hash, width, height) => {
  const page = await (await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2 })).newPage();
  page.on("pageerror", (e) => errors.push(`${name}: ${e.message}`));
  await page.goto(`${WEB}/${hash}`);
  return page;
};
const landed = async (page) => {
  await page.waitForSelector('[data-step="landed"]', { timeout: 10_000 });
  await page.waitForTimeout(1100);
  return { verdict: await page.locator("[data-verdict]").getAttribute("data-verdict"), words: await page.getByRole("status").innerText() };
};
const shoot = (page, name) => (out ? page.screenshot({ path: `${out}/${name}.png` }) : undefined);

const desk = await open("desk", "#tap", 1000, 760);
await desk.getByText("Waiting for a tap").waitFor();
await desk.waitForTimeout(600);
await shoot(desk, "waiting");

// What a phone does with a card's link: opens it.
const { tap } = await (await fetch(`${WEB}/tap/pretend`, { method: "POST" })).json();
const phone = await open("phone", `#tap=${tap}`, 390, 844);
await Promise.all([phone, desk].map((p) => p.waitForSelector('[data-step="woven"]')));
await phone.waitForTimeout(1000);
await Promise.all([shoot(phone, "phone-woven"), shoot(desk, "desk-woven")]);
const [a, b] = await Promise.all([landed(phone), landed(desk)]);
await Promise.all([shoot(phone, "phone-good"), shoot(desk, "desk-good")]);
check(a.verdict === "good" && /chip signed this tap/.test(a.words), "the phone that tapped says it's good");
check(b.verdict === "good" && a.words === b.words, "the other screen says the same");
check(!(await phone.evaluate(() => location.hash)).includes(tap), "the link isn't left in the address");

const copy = await open("copy", `#tap=${tap}`, 390, 844);
const c = await landed(copy);
await shoot(copy, "copy");
check(c.verdict === "bad" && /already used/.test(c.words), "the same link again is refused");
const forged = await landed(await open("forged", `#tap=${"ab".repeat(24)}`, 390, 844));
check(forged.verdict === "bad", "a made-up link is refused");
const sticker = await open("sticker", "#sticker=0", 390, 844);
const s = await landed(sticker);
await shoot(sticker, "sticker");
check(s.verdict === "named" && /copied/.test(s.words), "a plain sticker names a permission and proves nothing");

// What the iPhone app does with a blank card: carries messages until it's set up, then until the chip has answered.
const post = async (path, body) => (await fetch(`${WEB}/${path}`, { method: "POST", body: JSON.stringify(body) })).json();
const blank = new PretendCard();
const carry = async (path, step) => {
  while (step.send) step = await post(`${path}/${step.talk}`, { heard: bytesToHex(blank.send(hexToBytes(step.send))) });
  return step;
};
const made = await carry("tags", await post("tags", { uid: bytesToHex(blank.uid), page: "https://trial.example/", which: 1 }));
check(made.tag?.uid === bytesToHex(blank.uid), "a blank card is set up through a phone");
const wait = await open("wait", "#tap", 390, 844);
await wait.waitForTimeout(600);
const live = await carry("tap", await post("tap", { tap: tapIn(blank.tap()), live: true }));
check(live.live === true, "its chip answers when asked");
const w = await landed(wait);
check(w.verdict === "good" && /Deploy/.test(w.words), "and a waiting screen shows that tap");
check(errors.length === 0, `no errors on the pages${errors.length ? `: ${errors.join("; ")}` : ""}`);
await browser.close();
process.exit(failed ? 1 : 0);
