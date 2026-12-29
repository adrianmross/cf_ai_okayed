// The sample approver app against a running okayed: node scripts/e2e-approver.mjs [okayed-url] [app-url]
// Pairs the app through okayed's Settings, then allows, denies and refuses requests from it.
import { chromium } from "playwright";

const BASE = process.argv[2] ?? "http://localhost:8787";
const APP = process.argv[3] ?? "http://localhost:5175";
const SHOTS = process.env.SHOTS;
const PR = "github:acme/web/pull/182@3f9a1c2e4b5d6f708192a3b4c5d6e7f801234567";
let failed = false;
const check = (cond, what) => {
  console.log(`${cond ? "✓" : "✗"} ${what}`);
  if (!cond) failed = true;
};
async function call(method, path, token, body) {
  const r = await fetch(BASE + path, { method, headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, ...(body ? { body: JSON.stringify(body) } : {}) });
  if (!r.ok) throw new Error(`${method} ${path} → ${r.status} ${await r.text()}`);
  return r.json();
}

const browser = await chromium.launch();
const errors = [];
try {
  // The person's okayed, in one browser.
  const okayed = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  okayed.on("pageerror", (e) => errors.push(`okayed: ${e}`));
  await okayed.goto(BASE);
  const { userId, ownerToken } = await call("POST", "/api/users", "");
  const u = `/api/u/${userId}`;
  await okayed.evaluate(([k, v]) => localStorage.setItem(k, v), ["okayed.session.v0", JSON.stringify({ api: BASE, userId, ownerToken })]);
  const { token } = await call("POST", `${u}/agents`, ownerToken, { name: "assistant" });
  await call("PUT", `${u}/policy`, ownerToken, { rules: [] });

  // The approver app, on a phone.
  const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: SHOTS ? 2 : 1, hasTouch: true })).newPage();
  phone.on("pageerror", (e) => errors.push(`app: ${e}`));
  const shot = (name) => SHOTS && phone.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
  await phone.goto(APP);
  const key = (await phone.getByTestId("public-key").textContent()).trim();
  const address = `${BASE}${u}`;
  await phone.getByText("Pair by key instead").click();
  await phone.getByLabel(/shown there, and paste it here/).fill(address);
  await phone.getByRole("button", { name: "Connect" }).click();
  await phone.getByText("doesn't know this key yet").waitFor();
  check(true, "the app can't connect before it's paired");
  await shot("pair");

  await okayed.goto(`${BASE}/#settings`);
  await okayed.reload();
  await okayed.getByText("Pair by key instead").click();
  await okayed.getByLabel("The app's public key").fill(key);
  await okayed.getByLabel("The app's name").fill("My phone");
  await okayed.getByRole("button", { name: "Pair", exact: true }).click();
  await okayed.getByText("App paired.").waitFor();
  check((await okayed.getByText(address).count()) > 0, "Settings shows the address the app needs");
  await phone.getByRole("button", { name: "Connect" }).click();
  await phone.getByText("Nothing is waiting for you.").waitFor();
  check(true, "paired from Settings");

  const ask = (act, res, why) => call("POST", `${u}/requests`, token, { act, res: [res], why });
  const status = (id) => call("GET", `${u}/requests/${id}?wait=10`, token);
  /** Drags the swipe track, named for what it does, right to allow or left to deny. */
  const swipe = async (name, rightward) => {
    const box = await phone.getByRole("button", { name }).last().boundingBox();
    const y = box.y + box.height / 2;
    const [from, to] = rightward ? [box.x + 26, box.x + box.width + 60] : [box.x + box.width - 26, box.x - 20];
    await phone.mouse.move(from, y);
    await phone.mouse.down();
    await phone.mouse.move(to, y, { steps: 18 });
    await phone.mouse.up();
  };

  const merge = await ask("github.pr.merge", PR, "Reviewed, CI is green");
  await phone.getByText(/^You're signing:/).waitFor();
  check(await phone.getByText("Lets assistant merge PR #182 in acme/web at 3f9a1c2, once, within the next 15 minutes.").isVisible(), "the app says what it signs");
  check(await phone.getByText(PR).isVisible(), "and names the exact commit");
  await phone.waitForTimeout(500); // the card rises first
  await shot("request");
  await swipe("Allow once", true);
  const st = await status(merge.request.id);
  const proof = st.grant && JSON.parse(st.grant.content).assurance;
  check(st.status === "granted" && proof.method === "approver" && proof.proof.approver === key, "a swipe in the app issues the permission, with the app's signature on it");
  await shot("allowed");

  const deploy = await ask("site.deploy", "site:example.com/production", "Ship the new home page");
  await phone.getByText(/^You're signing:/).waitFor();
  await phone.waitForTimeout(500);
  await phone.getByRole("button", { name: "Deny", exact: true }).click();
  await phone.waitForTimeout(400);
  await swipe("Swipe to deny", false);
  check((await status(deploy.request.id)).status === "denied", "denied from the app");

  // Something between okayed and the app changes the request.
  await phone.route("**/approvers/inbox", async (route) => {
    const r = await route.fetch();
    const items = await r.json();
    await route.fulfill({ response: r, json: items.map((i) => ({ ...i, draft: { ...i.draft, res: ["site:example.com/staging"] } })) });
  });
  const changed = await ask("site.deploy", "site:example.com/production", "Ship it");
  await phone.getByText("The request doesn't match what you'd be signing.").waitFor();
  check((await phone.getByRole("button", { name: "Allow once" }).count()) === 0, "a changed request can't be allowed");
  await shot("changed");
  await phone.unroute("**/approvers/inbox");

  await call("DELETE", `${u}/approvers/${key}`, ownerToken);
  await phone.getByText("no longer knows this app").waitFor();
  check(true, "unpaired, the app says so");

  await call("POST", `${u}/cards/${changed.cardId}/deny`, ownerToken, {});

  // Again by the link, on a phone that can ask for a fingerprint.
  const cdp = await phone.context().newCDPSession(phone);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  await phone.evaluate(() => localStorage.clear());
  await phone.reload();
  const { code } = await call("POST", `${u}/approvers/invite`, ownerToken, {});
  await phone.getByLabel(/paste the link here/).fill(`${address}#pair=${code}`);
  await phone.getByLabel(/each time I allow/).waitFor();
  await shot("pair-link");
  await phone.getByRole("button", { name: "Pair", exact: true }).click();
  await phone.getByText("Nothing is waiting for you.").waitFor();
  await okayed.reload();
  await okayed.getByText("Checks your face, fingerprint or passcode before each allow.").waitFor();
  check(true, "paired by link, with a passkey, and Settings says so");
  if (SHOTS) await okayed.getByText("Sample approver").locator("xpath=ancestor::section[1]").screenshot({ path: `${SHOTS}/settings.png` });

  const guarded = await ask("github.pr.merge", PR, "Reviewed, CI is green");
  await phone.getByText(/^You're signing:/).waitFor();
  await phone.waitForTimeout(500);
  await cdp.send("WebAuthn.setUserVerified", { authenticatorId, isUserVerified: false });
  await swipe("Allow once", true);
  await phone.getByText(/face or fingerprint check was closed/).waitFor();
  check((await call("GET", `${u}/requests/${guarded.request.id}`, token)).status === "pending", "without the fingerprint, nothing is allowed and the request stays open");
  await cdp.send("WebAuthn.setUserVerified", { authenticatorId, isUserVerified: true });
  await phone.waitForTimeout(500);
  await swipe("Allow once", true);
  const both = await status(guarded.request.id);
  const two = both.grant && JSON.parse(both.grant.content).assurance.proof;
  check(both.status === "granted" && two.also?.length === 1 && two.also[0].alg === "webauthn-p256", "with it, the permission carries both signatures");

  const refused = await ask("site.deploy", "site:example.com/production", "Ship it again");
  await phone.getByText(/^You're signing:/).waitFor();
  await phone.waitForTimeout(500);
  await cdp.send("WebAuthn.setUserVerified", { authenticatorId, isUserVerified: false });
  await phone.getByRole("button", { name: "Deny", exact: true }).click();
  await phone.waitForTimeout(400);
  await swipe("Swipe to deny", false);
  check((await status(refused.request.id)).status === "denied", "a deny doesn't ask for it");
} catch (e) {
  check(false, String(e));
} finally {
  await browser.close();
}
check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join("; ")}` : ""}`);
process.exit(failed ? 1 : 0);
