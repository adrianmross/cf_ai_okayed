// The demo in a real browser, end to end: node scripts/e2e-web.mjs [web-url]
// Needs the Worker (wrangler dev --env local) and the web app (vite) running. A virtual platform authenticator
// stands in for the passkey, so the passkey ceremony is the real WebAuthn one.
import { chromium } from "playwright";

const WEB = process.argv[2] ?? "http://localhost:5173";
let failed = false;
const check = (cond, what) => {
  console.log(`${cond ? "✓" : "✗"} ${what}`);
  if (!cond) failed = true;
};

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
const cdp = await ctx.newCDPSession(page);
await cdp.send("WebAuthn.enable");
await cdp.send("WebAuthn.addVirtualAuthenticator", {
  options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
});

/** Sends a chat message once the assistant has finished its last reply (the composer ignores Enter while busy). */
async function say(text) {
  await page.waitForSelector('button[aria-label="Send"]', { timeout: 30000 });
  await page.fill("textarea", text);
  await page.keyboard.press("Enter");
}

/** The latest card's swipe track, once it has risen and the chat has finished scrolling to it. */
async function latestTrack(name) {
  const track = page.getByRole("button", { name }).last();
  await track.waitFor({ timeout: 20000 });
  await track.scrollIntoViewIfNeeded();
  await page.waitForTimeout(900);
  // Still moving on a slow machine: wait until it has stayed put, as a person would.
  for (let i = 0, still = 0, last = ""; still < 4 && i < 60; i++) {
    const at = JSON.stringify(await track.boundingBox());
    still = at === last ? still + 1 : 0;
    last = at;
    await page.waitForTimeout(100);
  }
  return track;
}

/** Drags across a track's box: from its start to its end, or back. */
async function drag(box, rightward) {
  const y = box.y + box.height / 2;
  const [from, to] = rightward ? [box.x + 26, box.x + box.width - 6] : [box.x + box.width - 26, box.x + 4];
  await page.mouse.move(from, y);
  await page.mouse.down();
  await page.mouse.move(to, y, { steps: 18 });
  await page.mouse.up();
}

/**
 * One hold: press a pill, wait for its chips, rest on one, slide up into the track by the knob, and swipe. The
 * track's box is taken first, as its name changes to what it says during the hold.
 */
async function holdAndSwipe(pillName, chip, track, rightward) {
  const box = await track.boundingBox();
  const pill = await page.getByRole("button", { name: pillName, exact: true }).last().boundingBox();
  await page.mouse.move(pill.x + pill.width / 2, pill.y + pill.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(400);
  const c = await page.locator(`[data-chip="${chip}"]`).boundingBox();
  await page.mouse.move(c.x + c.width / 2, c.y + c.height / 2, { steps: 6 });
  await page.waitForTimeout(350);
  const y = box.y + box.height / 2;
  const [into, to] = rightward ? [box.x + 30, box.x + box.width - 6] : [box.x + box.width - 30, box.x + 4];
  await page.mouse.move(into, y, { steps: 6 });
  await page.mouse.move(to, y, { steps: 16 });
  await page.mouse.up();
}

try {
  await page.goto(WEB);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.click("text=Start the demo");
  await page.waitForSelector("text=What should we do?", { timeout: 15000 });
  check(true, "a new account opens on the chat");

  await page.click("text=Merge PR #182 in okayed");
  await page.waitForSelector("text=/^Merged PR #182 into adrianmross\\/okayed/", { timeout: 20000 });
  check(await page.isVisible("text=by your rules"), "a checked merge is allowed by the default rules: one line, and a one-line reply");
  await page.getByRole("button", { name: /^Merge PR #182.*by your rules/ }).click();
  check(await page.getByText("Your rule:").waitFor({ timeout: 5000 }).then(() => true, () => false) && await page.getByText("by your rules").count() === 1, "opening the line names the rule, the time and the uses, and repeats nothing");

  await say("Deploy example to production");
  const allow = await latestTrack("Allow once");
  check(await page.isVisible("text=High risk") && await page.isVisible("text=/Allow Assistant to deploy/"), "a production deploy asks, with a high-risk approval card in plain words");
  check(await page.getByText("needs you").count() === 0 && await page.getByRole("log").getByText("Deploy example.com to production", { exact: true }).count() === 0, "while its card asks, the action has no line of its own to say it twice");
  await drag(await allow.boundingBox(), true);
  await page.waitForSelector("text=Deployed example.com to production.", { timeout: 30000 });
  check(await page.isVisible("text=with a passkey"), "swiping allows it with a passkey bound to the request, and the assistant carries on");

  await say("Buy example.org for $12");
  await latestTrack("Pay $12.00");
  await page.getByRole("button", { name: "Not now" }).last().click();
  await page.waitForTimeout(300);
  await drag(await page.getByRole("button", { name: "Swipe for not now" }).last().boundingBox(), false);
  await page.waitForSelector("text=/Okay, I won't/", { timeout: 20000 });
  check(true, "a purchase asks with a money card; Not now, then a swipe left, stops it, and the assistant says so");

  await say("Deploy example to production");
  await holdAndSwipe("Always", "forever", await latestTrack("Allow once"), true);
  await page.waitForSelector("text=Rule added: allowed from now on.", { timeout: 10000 });
  await page.waitForFunction(() => document.body.innerText.split("Deployed example.com to production.").length > 2, null, { timeout: 30000 });
  check(true, "holding Always, resting on ∞ and swiping makes a rule and allows this one with one passkey prompt");

  await say("Deploy buzz.dev to production");
  await holdAndSwipe("Deny", "day", await latestTrack("Allow once"), false);
  await page.waitForSelector("text=Rule added: blocked from now on.", { timeout: 10000 });
  await page.waitForFunction(() => document.body.innerText.split("Okay, I won't").length > 2, null, { timeout: 20000 });
  check(true, "holding Deny, resting on 1d and swiping left blocks requests like it for a day, and refuses this one");

  check(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1), "a long chat scrolls inside its own page, so a new card is never below the screen");

  await page.getByRole("button", { name: "Suggestions" }).click({ timeout: 15000 });
  await page.getByRole("dialog").getByRole("button", { name: "Read the okayed repo" }).click();
  check(await page.getByText("12 open issues").waitFor({ timeout: 20000 }).then(() => true, () => false), "left alone, the message box offers suggestions in a bubble, and picking one sends it");

  await page.click('button:has-text("Transcript")');
  check(await page.isVisible("text=/\"assurance\": \"webauthn\"/"), "the transcript records the grant's passkey assurance");

  await page.click('a[title="Home"]');
  await page.click('button:has-text("Open the demo")');
  await page.waitForSelector("text=Deploy buzz.dev to production", { timeout: 20000 });
  check(new URL(page.url()).pathname === "/chat", "the home page stays at /, and opens the demo at /chat as it was");
  await page.goBack();
  await page.waitForSelector('button:has-text("Open the demo")', { timeout: 20000 });
  check(new URL(page.url()).pathname === "/", "going back shows the home page again");

  await page.goto(`${WEB}/design`);
  const line = page.getByRole("log", { name: "Line, a chat to try" });
  await line.getByRole("button", { name: "Allow", exact: true }).click();
  await line.getByRole("button", { name: /^Deploy example.com to staging.*with a passkey/ }).click({ timeout: 10000 });
  check(await line.getByText("used once").isVisible(), "the design page shows each look of an approval in a chat, to try");
  await page.getByRole("radio", { name: "High risk" }).click();
  await line.getByRole("button", { name: "Deny", exact: true }).scrollIntoViewIfNeeded();
  await page.waitForTimeout(800);
  const deny = await line.getByRole("button", { name: "Deny", exact: true }).boundingBox();
  await page.mouse.move(deny.x + deny.width / 2, deny.y + deny.height / 2);
  await page.mouse.down();
  await page.mouse.move(deny.x - 320, deny.y + 6, { steps: 8 });
  await page.mouse.up();
  check(await line.getByText("Okay, production stays on #179.").waitFor({ timeout: 5000 }).then(() => true, () => false), "pressing Deny and swiping left in one movement denies, with no wait for a hold");
  const elsewhere = page.locator("#elsewhere");
  await elsewhere.locator('[data-place="slack"]').getByRole("button", { name: "Don't allow" }).click();
  check(await elsewhere.getByRole("button", { name: "Don't allow" }).count() === 0 && await elsewhere.locator('[data-place="text"]').getByText("Not allowed:").isVisible(), "the same request shows as a message elsewhere, and answered in one place it's answered in all");
  await page.goto(`${WEB}/playground/#components`);
  await page.waitForURL("**/design#card", { timeout: 10000 });
  await page.locator("#card").getByRole("button", { name: "Tap", exact: true }).or(page.locator("#card").getByRole("radio", { name: "Tap", exact: true })).click();
  check(await page.getByTestId("install").innerText().then((t) => t.endsWith("/r/approval-card.json")), "the components are on the design page, where their old playground link leads");

  await page.goto(`${WEB}/design#pieces`);
  const no = page.locator("#pieces").getByRole("button", { name: "Not now", exact: true }).first();
  await no.waitFor({ timeout: 20000 });
  for (const key of ["Enter", "Space"]) {
    await no.focus();
    await page.keyboard.press(key);
    await page.waitForTimeout(300);
  }
  check(await page.getByText("SwipeDecide (row): onBack()").count() === 2 && await page.getByText("SwipeDecide (row): onAllow()").count() === 0, "Enter and Space on Not now answer no, never yes");

  await page.goto(`${WEB}/activity`);
  await page.click('button[role="tab"]:has-text("History")');
  await page.waitForSelector("text=/^[0-9a-f]{8}…[0-9a-f]{4}$/", { timeout: 10000 });
  const receipts = await page.locator("text=/^[0-9a-f]{8}…[0-9a-f]{4}$/").count();
  check(receipts >= 3, `History keeps a signed receipt for each permission (${receipts})`);

  await page.goto(`${WEB}/#rules`);
  check(await page.waitForURL("**/rules", { timeout: 5000 }).then(() => true, () => false), "an old link to a view (/#rules) opens it at its own path");
  const rule = await page.waitForSelector("text=Deploy to production", { timeout: 10000 }).catch(() => null);
  check(rule !== null, "the new rule is in Rules");
  check(await page.locator("button", { hasText: "Deploy" }).filter({ hasText: "Blocked" }).count() >= 1, "so is the block, as a Blocked tile");
  await page.click("text=Merge PRs");
  await page.click('button[aria-pressed="false"]:has-text("Ask me")');
  await page.click('button:has-text("Save")');
  await page.waitForSelector("text=Rule saved.", { timeout: 10000 });
  check(true, "a rule can be changed in the Shortcuts-style editor");

  const tiles = () => page.locator("button.okayed-tile:visible").count();
  const all = await tiles();
  await page.getByRole("slider").focus();
  await page.keyboard.press("Home");
  await page.waitForSelector("text=/Everything asks you\\. Plus 3 of your own/", { timeout: 10000 });
  await page.waitForFunction((n) => [...document.querySelectorAll("button.okayed-tile")].filter((e) => e.offsetWidth).length < n, all, { timeout: 10000 });
  check((await tiles()) === 3, "the slider moves to Ask always, and keeps the three rules that are the person's own");
  await page.getByRole("button", { name: "Undo" }).first().click();
  await page.waitForFunction((n) => [...document.querySelectorAll("button.okayed-tile")].filter((e) => e.offsetWidth).length === n, all, { timeout: 10000 });
  check(true, "and Undo brings back the rules as they were");

  // Everything asks now, so the chat shows an everyday request in each of the looks Settings offers.
  await page.getByRole("slider").focus();
  await page.keyboard.press("Home");
  await page.waitForSelector("text=/Everything asks you\\./", { timeout: 10000 });
  const question = "Comment on PR #182 in adrianmross/okayed?";
  for (const look of ["Line", "Reply", "Message box"]) {
    await page.goto(`${WEB}/settings`);
    const choice = page.getByRole("radiogroup", { name: "Everyday" }).or(page.getByRole("group", { name: "Everyday" })).getByRole("radio", { name: look, exact: true });
    await choice.waitFor({ timeout: 10000 });
    if (look === "Line") check(await choice.getAttribute("aria-checked") === "true", "everyday requests start as a line");
    await choice.click();
    await page.goto(`${WEB}/chat`);
    const replies = page.getByText(/^Commented on/);
    await page.getByText("buzz.dev").first().waitFor({ timeout: 20000 });
    const before = await replies.count();
    await say("Comment on PR #182: ship it");
    const asked = page.getByRole("group", { name: question });
    await asked.waitFor({ timeout: 20000 });
    if (process.env.E2E_LOOKS) await page.waitForTimeout(700).then(() => page.screenshot({ path: `${process.env.E2E_LOOKS}/${look[0]}.png` }));
    const once = await asked.count() === 1 && await page.getByText("needs you").count() === 0;
    const typing = await page.locator("textarea").isVisible();
    await asked.getByRole("button", { name: "Allow", exact: true }).click();
    await page.waitForFunction((n) => [...document.querySelectorAll("p")].filter((p) => p.textContent.startsWith("Commented on")).length > n, before, { timeout: 20000 });
    check(once && typing === (look !== "Message box") && await page.locator("textarea").isVisible(), `Settings can show an everyday request as: ${look}`);
    if (process.env.E2E_LOOKS) await page.waitForTimeout(700).then(() => page.screenshot({ path: `${process.env.E2E_LOOKS}/${look[0]}2.png` }));
  }
} catch (e) {
  check(false, `the flow ran to the end (${e.stack.replace(/\n\s*/g, " | ").slice(0, 700)})`);
  if (process.env.E2E_SHOT) await page.screenshot({ path: process.env.E2E_SHOT, fullPage: true });
}
check(errors.length === 0, `no page errors${errors.length ? `: ${errors[0]}` : ""}`);
await browser.close();
process.exit(failed ? 1 : 0);
