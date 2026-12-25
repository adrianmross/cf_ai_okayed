// What the tests talk to: a real okayed on Node, and an API that checks permissions with @okayed/verify. Only GitHub
// is fake. Prints both addresses as one line of JSON.
import { createServer } from "node:http";
import { okayedServer } from "../../apps/node/src/server.ts";
import { Verifier } from "../../packages/verify/src/index.ts";

const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) =>
  String(url).startsWith("https://api.github.com/") ? Response.json({ merged: true, sha: JSON.parse(init.body).sha }) : realFetch(url, init);

const listen = (server) => new Promise((done) => server.listen(0, "127.0.0.1", () => done(`http://127.0.0.1:${server.address().port}`)));
const okayed = await listen(okayedServer({ secret: "11".repeat(32), db: ":memory:", limits: { signups: 1000 }, env: { GITHUB_TOKEN: "fake" } }));

let verifier;
const api = await listen(
  createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    const { pathname, searchParams } = new URL(req.url, "http://api");
    if (pathname === "/moved") return res.writeHead(302, { location: "/deploy/example.com/staging" }).end();
    const [, , host, env] = pathname.split("/");
    const user = req.headers["x-user"];
    const { issuer } = await (await fetch(`${okayed}/api/u/${user}/issuer`)).json();
    const check = await verifier.check({ method: req.method, url: req.url, headers: req.headers, body }, { issuer, url: `${okayed}/api/u/${user}` }, { act: "site.deploy", res: `site:${host}/${env}` });
    const seen = { body: body.toString(), note: searchParams.get("note"), authorization: req.headers.authorization };
    res.writeHead(check.ok ? 200 : check.status, { "content-type": "application/json" }).end(JSON.stringify({ ...check, seen }));
  }),
);
verifier = new Verifier({ origin: api });
console.log(JSON.stringify({ okayed, api }));
