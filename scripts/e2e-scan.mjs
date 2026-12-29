// The trial site in two browser windows that see each other's screens: node scripts/e2e-scan.mjs [folder for pictures]
// Checks an online seal, then connects the two directly. Build the site first: pnpm --filter @okayed/scan build
// The cameras are canvases and both ends are Chromium, so it says nothing about Safari or a lens.
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";

const out = process.argv[2];
if (out) mkdirSync(out, { recursive: true });
const PORT = 8799;
const WEB = `http://localhost:${PORT}`;
let failed = false;
const check = (cond, what) => {
  console.log(`${cond ? "✓" : "✗"} ${what}`);
  if (!cond) failed = true;
};
const server = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "preview", "--host", "localhost", "--port", String(PORT)], { cwd: new URL("../apps/scan/", import.meta.url).pathname, stdio: "ignore" });
process.on("exit", () => server.kill());
for (let i = 0; i < 50 && !(await fetch(WEB).then((r) => r.ok, () => false)); i++) await new Promise((r) => setTimeout(r, 100));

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
  window.__show = async (url) => (img = url ? await createImageBitmap(await (await fetch(url)).blob()) : undefined);
  navigator.mediaDevices.getUserMedia = async () => canvas.captureStream(30);
};

const browsers = await Promise.all([chromium.launch(), chromium.launch()]);
const open = async (browser, hash, viewport) => {
  const page = await (await browser.newContext({ viewport, deviceScaleFactor: 2 })).newPage();
  page.on("pageerror", (e) => check(false, `no errors on the page: ${e.message}`));
  await page.addInitScript(camera);
  await page.goto(`${WEB}/${hash}`);
  return page;
};
const phone = { width: 390, height: 844 };
const laptop = { width: 1180, height: 820 };

/** Holds one page's seal up to the other's camera until `done` is there. */
async function hold(from, seal, to, done, seconds = 20) {
  for (const until = Date.now() + seconds * 1000; Date.now() < until; ) {
    const box = await from.locator(seal).first().boundingBox({ timeout: 5000 }).catch(() => null);
    if (box) {
      const shot = await from.screenshot({ clip: { x: Math.max(0, box.x - 12), y: Math.max(0, box.y - 12), width: box.width + 24, height: box.height + 24 } });
      await to.evaluate((url) => window.__show(url), `data:image/png;base64,${shot.toString("base64")}`);
    }
    if (await done.isVisible()) return true;
    await to.waitForTimeout(80);
  }
  return false;
}
const picture = async (page, name) => out && page.screenshot({ path: `${out}/${name}.png` });
const words = async (page) => (await page.getByRole("status").innerText()).replace(/\s+/g, " ");

// ---------- online ----------
{
  const shows = await open(browsers[0], "#show", laptop);
  const reads = await open(browsers[1], "#check", phone);
  const another = reads.getByRole("button", { name: "Check another" });
  const read = async () => {
    await shows.waitForTimeout(400);
    const landed = reads.locator('[role="status"] li').first();
    if (!(await hold(shows, ".okayed-seal", reads, landed))) return "";
    await reads.waitForTimeout(600);
    return words(reads);
  };
  const again = async () => {
    await reads.evaluate(() => window.__show());
    await another.click();
  };
  await shows.getByRole("radio", { name: "Online" }).click();
  let said = await read();
  await picture(shows, "online-show");
  await picture(reads, "online-checked");
  check(/Still good/.test(said) && /Falcon-512, ML-DSA-44/.test(said), `an online seal is fetched and checked: ${said}`);
  await again();
  await shows.getByRole("radio", { name: "Taken back" }).click();
  said = await read();
  check(/^Taken back/.test(said), `one that was taken back says so: ${said.slice(0, 40)}`);
  await again();
  await shows.getByRole("radio", { name: "Good", exact: true }).click();
  await reads.route("**/handoff/*", (r) => r.abort());
  said = await read();
  await picture(reads, "online-not-checked");
  check(/Found, not checked/.test(said) && !/Still good/.test(said), `without the server it proves nothing, and says so: ${said}`);
  await Promise.all([shows, reads].map((p) => p.close()));
}

// ---------- two seals and no server ----------
for (const agrees of [true, false]) {
  const reader = await open(browsers[0], "#link", laptop);
  const holder = await open(browsers[1], "#link", phone);
  if (agrees) await picture(holder, "link-start");
  // From here on the site's server is gone for both of them.
  await Promise.all([reader, holder].map((p) => p.route("**/*", (r) => (/^(data|blob):/.test(r.request().url()) || /worker/.test(r.request().url()) ? r.continue() : r.abort()))));
  await reader.getByRole("button", { name: "Check one" }).click();
  await holder.getByRole("button", { name: "Show a permission" }).click();
  await reader.locator(".okayed-challenge").waitFor({ timeout: 10000 });
  if (agrees) await picture(reader, "link-reader");
  if (agrees) await picture(holder, "link-holder-scans");
  check(await hold(reader, ".okayed-challenge", holder, holder.getByText("Hold this up to their camera")), "the holder's camera reads the reader's seal");
  if (agrees) await picture(holder, "link-holder-shows");
  check(await hold(holder, ".okayed-challenge", reader, holder.getByText("Front desk is asking")), "the reader's camera reads one back, and the holder is asked");
  if (agrees) await picture(holder, "link-holder-asked");
  await holder.getByRole("button", { name: agrees ? "Show it" : "Don't show" }).click();
  if (agrees) {
    await reader.getByRole("status").waitFor({ timeout: 10000 });
    const said = await words(reader);
    await picture(reader, "link-reader-done");
    check(/Still good/.test(said) && /5,\d\d\d bytes/.test(said), `the whole permission comes straight over: ${said}`);
  } else {
    await reader.getByRole("alert").waitFor({ timeout: 10000 });
    check(/They said no/.test(await reader.getByRole("alert").innerText()), "a no sends nothing");
  }
  await Promise.all([reader, holder].map((p) => p.close()));
}
await Promise.all(browsers.map((b) => b.close()));
process.exit(failed ? 1 : 0);
