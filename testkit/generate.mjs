// Writes the test kit: node testkit/generate.mjs. Every key, nonce and time is fixed, so the output never changes
// unless the format does. The secrets are in the files on purpose. Never use them for anything else.
import { writeFileSync } from "node:fs";
import { ucanForGrant, didKey, signDelegation } from "../packages/interop/src/index.ts";
import { KIND, buildGrant, bytesToHex, eventId, grantId, grantTemplate, jcs, publicKeyOf, receiptTemplate, sha256Hex, signEs256k, signEvent, toHeader } from "../packages/grant/src/index.ts";

const NOW = 1_761_735_600;
const key = (n) => new Uint8Array(32).fill(n);
const PERSON = key(1), AGENT = key(2), STRANGER = key(3);
const aux = new Uint8Array(32);
const sign = (t, sk = PERSON) => signEvent(t, sk, aux);
const issuer = publicKeyOf(PERSON);
const RES = "site:example.com/staging";

const draft = { aud: "agent:assistant", act: "site.deploy", res: [RES], when: [], nbf: NOW, exp: NOW + 900, uses: 1, risk: "medium", from: { utterance: "yes, ship staging ✅", request: "r_1" }, key: publicKeyOf(AGENT) };
const grant = (over = {}, iss = issuer) => buildGrant({ ...draft, ...over }, iss, { method: "web-click", at: NOW }, "00112233445566778899aabbccddeeff".slice(0, 16));
const issue = (over) => sign(grantTemplate(grant(over)));
/** A grant changed after its id was worked out, or with fields a careful issuer would never sign, signed anyway. */
const odd = (change, reid = true, at) => {
  const g = { ...grant(), ...change };
  if (reid) g.id = grantId(g);
  return sign({ ...grantTemplate(g), ...(at ? { created_at: at } : {}) });
};
const retag = (name, value) => {
  const t = grantTemplate(grant());
  return sign({ ...t, tags: t.tags.map((x) => (x[0] === name ? [name, value] : x)) });
};
const good = issue();
const flip = (hex) => (hex[0] === "0" ? "1" : "0") + hex.slice(1);

// ---------- canonical JSON ----------
const jcsCases = [
  ["keys are sorted, with no spaces", { b: 1, a: [true, null, "x"], c: {} }],
  ["keys sort by UTF-16 code units, so an emoji comes before U+FB33", { "\ufb33": 1, "😀": 2, é: 3, a: 4 }],
  ["only what JSON must escape is escaped", { s: "\u0000\b\t\n\f\r\u001f\"\\/\u007f\u2028é😀" }],
].map(([name, value]) => ({ name, value, canonical: jcs(value), sha256: sha256Hex(jcs(value)) }));

// ---------- grants ----------
const swapped = { ...good, content: good.content.replace("staging", "preview") };
const grants = [
  ["a grant tied to the agent's key", good, true],
  ["a grant with no key", issue({ key: undefined }), true],
  ["a grant with a condition, for two targets", issue({ when: [{ c: "before", v: NOW + 60 }], res: [RES, "site:example.com/preview"] }), true],
  ["the signature has one digit changed", { ...good, sig: flip(good.sig) }, false],
  ["the content was changed after signing", swapped, false],
  ["the content was changed and the event id worked out again", { ...swapped, id: eventId(swapped) }, false],
  ["signed by a stranger who names the person as issuer", sign(grantTemplate(grant()), STRANGER), false],
  ["a stranger's own valid grant", sign(grantTemplate(grant({}, publicKeyOf(STRANGER))), STRANGER), false],
  ["the grant id doesn't match its content", odd({ uses: 99 }, false), false],
  ["the event is another kind", sign({ ...grantTemplate(grant()), kind: KIND.receipt }), false],
  ["the content isn't canonical JSON", sign({ ...grantTemplate(grant()), content: JSON.stringify(grant()) }), false],
  ["a format version from the future", odd({ v: 1 }), false],
  ["the expiration tag is later than exp", retag("expiration", String(NOW + 90000)), false],
  ["the x tag names another grant", retag("x", "ab".repeat(32)), false],
  ["it has no end", odd({ exp: undefined }), false],
  ["its end isn't a whole number", odd({ exp: NOW + 900.5 }), false],
  ["it has no start", odd({ nbf: undefined }, true, NOW), false],
  ["it names no targets", odd({ res: [] }), false],
  ["it has zero uses", odd({ uses: 0 }), false],
  ["the agent key isn't a point on the curve", odd({ key: "ff".repeat(32) }), false],
].map(([name, event, valid]) => ({ name, valid, event }));

// ---------- requests ----------
const URL_ = "https://api.example.com/deploy/staging?dry=0";
const BODY = '{"note":"café"}';
const proof = (o = {}) => {
  const tags = o.tags ?? [["u", o.u ?? URL_], ["method", o.method ?? "POST"], ["payload", sha256Hex(o.body ?? BODY)], ["x", o.x ?? JSON.parse(good.content).id], ["nonce", "0f".repeat(16)]];
  return sign({ kind: o.kind ?? 27235, created_at: o.at ?? NOW + 10, tags: [...tags, ...(o.more ?? [])], content: "" }, o.by ?? AGENT);
};
const idOf = (e) => JSON.parse(e.content).id;
function request(name, expect, o = {}) {
  const event = "grant" in o ? o.grant : good;
  const p = "proof" in o ? o.proof : proof({ x: event && idOf(event) });
  const headers = {};
  if (event) headers["okayed-grant"] = toHeader(event);
  if (p) headers["okayed-proof"] = toHeader(p);
  return { name, expect, now: o.now ?? NOW + 10, needs: { act: "site.deploy", res: RES, ...o.needs }, request: { method: "POST", url: URL_, body: BODY, ...o.request, headers: { ...headers, ...o.headers } } };
}
const cond = (when) => issue({ when });
const requests = [
  request("a signed request, as it should be", "ok"),
  request("the host in capitals and a fragment, which mean the same URL", "ok", { request: { url: URL_.replace("api.example.com", "API.Example.com") + "#top" } }),
  request("in the last second of the grant", "ok", { now: NOW + 899, proof: proof({ at: NOW + 899 }) }),
  request("a signature exactly 60 seconds old", "ok", { now: NOW + 70 }),
  request("a signature 60 seconds ahead of the clock", "ok", { proof: proof({ at: NOW + 70 }) }),
  request("checks the API confirmed", "ok", { grant: cond([{ c: "checks.pass" }]), needs: { facts: { "checks.pass": true } } }),
  request("before the cut-off time", "ok", { grant: cond([{ c: "before", v: NOW + 11 }]) }),
  request("no permission at all", "missing", { grant: null, proof: null }),
  request("a permission header that isn't one", "missing", { grant: null, headers: { "okayed-grant": "not base64!" } }),
  request("no signature", "invalid", { proof: null }),
  request("signed by a stranger with a copy of the grant", "invalid", { proof: proof({ by: STRANGER }) }),
  request("a grant with no key, so nothing shows who is asking", "invalid", { grant: issue({ key: undefined }) }),
  request("a stranger's grant", "invalid", { grant: sign(grantTemplate(grant({}, publicKeyOf(STRANGER))), STRANGER) }),
  request("a signature made for another grant", "invalid", { proof: proof({ x: "ab".repeat(32) }) }),
  request("a signature 61 seconds old", "invalid", { now: NOW + 71 }),
  request("a signature 61 seconds ahead of the clock", "invalid", { proof: proof({ at: NOW + 71 }) }),
  request("the body was changed", "invalid", { request: { body: BODY.replace("café", "cafe") } }),
  request("the method was changed", "invalid", { request: { method: "PUT" } }),
  request("the query was changed", "invalid", { request: { url: URL_.replace("dry=0", "dry=1") } }),
  request("sent to another host", "invalid", { request: { url: URL_.replace("api.", "evil.") } }),
  request("sent over http", "invalid", { request: { url: URL_.replace("https", "http") } }),
  request("a repeated tag that could be read two ways", "invalid", { proof: proof({ more: [["u", "https://evil.example.com/"]] }) }),
  request("the signature is another kind of event", "invalid", { proof: proof({ kind: 1 }) }),
  request("the signature's own signature is wrong", "invalid", { proof: { ...proof(), sig: flip(proof().sig) } }),
  request("at the moment the grant ends", "refused", { now: NOW + 900, proof: proof({ at: NOW + 900 }) }),
  request("before the grant starts", "refused", { now: NOW - 1, proof: proof({ at: NOW - 1 }) }),
  request("another target", "refused", { needs: { res: "site:example.com/production" } }),
  request("another action", "refused", { needs: { act: "github.read", res: "github:acme/web" } }),
  request("a condition nobody has heard of", "refused", { grant: cond([{ c: "moon.full" }]), needs: { facts: { "moon.full": true } } }),
  request("checks the API couldn't confirm", "refused", { grant: cond([{ c: "checks.pass" }]) }),
  request("checks that failed", "refused", { grant: cond([{ c: "checks.pass" }]), needs: { facts: { "checks.pass": false } } }),
  request("at the cut-off time", "refused", { grant: cond([{ c: "before", v: NOW + 10 }]) }),
];

// ---------- okayed's answers ----------
const about = { grant: idOf(good), act: "site.deploy", res: RES, proof: proof().id };
const receipt = (over = {}, by = PERSON) => sign(receiptTemplate({ v: 0, use: 1, left: 0, at: NOW + 10, ...about, ...over }), by);
const answers = [
  ["a yes signed for this request", { ok: true, left: 0, receipt: receipt() }, true],
  ["a yes with no signature", { ok: true, left: 0 }, false],
  ["a yes signed by a stranger", { ok: true, left: 0, receipt: receipt({}, STRANGER) }, false],
  ["a yes to an earlier request", { ok: true, left: 0, receipt: receipt({ proof: "ab".repeat(32) }) }, false],
  ["a yes that names no request", { ok: true, left: 0, receipt: receipt({ proof: undefined }) }, false],
  ["a yes for another target", { ok: true, left: 0, receipt: receipt({ res: "site:example.com/preview" }) }, false],
  ["a yes for another grant", { ok: true, left: 0, receipt: receipt({ grant: "ab".repeat(32) }) }, false],
  ["some other event the person signed", { ok: true, left: 0, receipt: good }, false],
  ["a no", { ok: false, code: "revoked", reason: "the grant was revoked" }, false],
].map(([name, answer, accept]) => ({ name, accept, answer }));

// ---------- UCANs ----------
const b64 = (b) => Buffer.from(b).toString("base64");
const payload = ucanForGrant(grant(), { audience: didKey(publicKeyOf(AGENT)) });
const token = await signDelegation({ ...payload, exp: NOW + 299 }, async (m) => signEs256k(m, PERSON));
const at = (find) => Buffer.from(token).indexOf(find);
const patch = (find, put) => {
  const b = Buffer.from(token);
  b.write(put, at(find));
  return b;
};
const badSig = Uint8Array.from(token);
badSig[10] ^= 1;
const ucans = [
  ["a delegation from the person to the agent", token, true],
  ["the target was changed", patch("staging", "preview"), false],
  ["the command was changed", patch("/site/deploy", "/site/delete"), false],
  ["the signature has one bit changed", badSig, false],
  ["a byte was added to the end", Buffer.concat([token, Buffer.from([0])]), false],
].map(([name, t, valid]) => ({ name, valid, token: b64(t) }));

const write = (file, what) => writeFileSync(new URL(file, import.meta.url), `${JSON.stringify(what, null, 2)}\n`);
const keys = Object.fromEntries(Object.entries({ person: PERSON, agent: AGENT, stranger: STRANGER }).map(([k, s]) => [k, { secret: bytesToHex(s), public: publicKeyOf(s) }]));
write("jcs.json", { cases: jcsCases });
write("grants.json", { keys, issuer, cases: grants });
write("requests.json", { keys, issuer, cases: requests });
write("answers.json", { issuer, request: about, cases: answers });
write("ucans.json", { issuer: didKey(issuer), agent: didKey(publicKeyOf(AGENT)), payload: { ...payload, nonce: bytesToHex(payload.nonce), exp: NOW + 299 }, cases: ucans });
