// Builds the npm packages, packs them as they'd be published, and uses them from an empty project the way a stranger
// would: node scripts/check-packages.mjs. It publishes nothing. The tarballs stay in dist/npm to look through.
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const PACKAGES = ["packages/engine", "packages/grant", "packages/client", "packages/verify", "packages/approver", "apps/mcp"];
const run = (cmd, args, cwd = root) => execFileSync(cmd, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });

const out = join(root, "dist/npm");
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const p of PACKAGES) rmSync(join(root, p, "dist"), { recursive: true, force: true });
run("pnpm", ["packages:build"]);
for (const p of PACKAGES) run("pnpm", ["pack", "--pack-destination", out], join(root, p));
const tarballs = readdirSync(out).map((f) => join(out, f));

for (const t of tarballs) {
  const files = run("tar", ["-tzf", t]).trim().split("\n").map((f) => f.replace("package/", ""));
  const manifest = JSON.parse(run("tar", ["-xzOf", t, "package/package.json"]));
  const stray = files.filter((f) => !/^(dist\/.+\.(js|d\.ts)|package\.json|README\.md|LICENSE|vectors\.json)$/.test(f));
  const problems = [
    ...(stray.length ? [`unexpected files: ${stray.join(", ")}`] : []),
    ...["README.md", "LICENSE"].filter((f) => !files.includes(f)).map((f) => `no ${f}`),
    ...(JSON.stringify(manifest).includes("workspace:") ? ["still points at the workspace"] : []),
    ...(JSON.stringify([manifest.exports, manifest.bin]).includes("src/") ? ["still points at the source"] : []),
  ];
  if (problems.length) throw new Error(`${manifest.name}: ${problems.join("; ")}`);
  console.log(`✓ ${manifest.name}@${manifest.version}: ${files.length} files`);
}

// Publishing must reach these packages and no others in the workspace.
const open = JSON.parse(run("pnpm", ["-r", "ls", "--depth", "-1", "--json"])).filter((p) => !p.private).map((p) => p.name).sort();
const packed = PACKAGES.map((p) => JSON.parse(readFileSync(join(root, p, "package.json"), "utf8")).name).sort();
if (open.join() !== packed.join()) throw new Error(`mark these private or pack them: ${open.filter((n) => !packed.includes(n)).join(", ")}`);
console.log("✓ nothing else in the workspace can be published");

const app = mkdtempSync(join(tmpdir(), "okayed-packages-"));
writeFileSync(join(app, "package.json"), JSON.stringify({ name: "stranger", private: true, type: "module" }));
run("npm", ["install", "--no-audit", "--no-fund", "--silent", ...tarballs, "typescript@5.9", "@types/node@22"], app);
cpSync(join(root, "testkit"), join(app, "testkit"), { recursive: true });
writeFileSync(
  join(app, "use.ts"),
  `import { readFileSync } from "node:fs";
import { OkayedClient, type Answer } from "@okayed/client";
import { agentKey, fetchWithGrant } from "@okayed/client/signed";
import { checkApproval } from "@okayed/approver";
import { registerTools } from "@okayed/mcp/tools";
import { Verifier, type Checked, type Needs } from "@okayed/verify";

const kit = JSON.parse(readFileSync("testkit/requests.json", "utf8")) as { issuer: string; cases: { name: string; expect: string; now: number; needs: Needs; request: { method: string; url: string; body: string; headers: Record<string, string> } }[] };
let wrong = 0;
for (const c of kit.cases) {
  const verifier = new Verifier({ now: () => c.now, fetch: (async () => Response.json({ ok: false, reason: "asked" })) as typeof fetch });
  const got: Checked = await verifier.check(new Request(c.request.url, c.request), { issuer: kit.issuer, url: "https://okayed.test" }, c.needs);
  const said = got.ok ? "ok" : got.reason === "asked" ? "ok" : got.code;
  if (said !== c.expect) (wrong++, console.error("✗", c.name, said));
}
const client = new OkayedClient({ api: "https://okayed.test", user: "u", token: "t", fetch: (async () => Response.json({ status: "denied", reason: "no" })) as typeof fetch });
const answer: Answer = await client.status("r_1");
if (wrong || answer.status !== "denied" || agentKey().public.length !== 64 || typeof fetchWithGrant !== "function" || typeof registerTools !== "function" || checkApproval({}, 0).ok) process.exit(1);
console.log("✓ works from an empty project, on all " + kit.cases.length + " test kit requests");
`,
);
writeFileSync(join(app, "tsconfig.json"), JSON.stringify({ compilerOptions: { target: "ES2022", module: "NodeNext", strict: true, skipLibCheck: false, types: ["node"], lib: ["ES2022", "DOM", "DOM.Iterable"] }, include: ["use.ts"] }));
run("npx", ["tsc"], app);
console.log("✓ its types check in strict mode");
process.stdout.write(run("node", ["use.js"], app));
try {
  execFileSync("npx", ["okayed-mcp"], { cwd: app, encoding: "utf8", stdio: "pipe", env: { ...process.env, OKAYED_API: "", OKAYED_USER: "", OKAYED_TOKEN: "" } });
} catch (e) {
  if (!/Set OKAYED_API/.test(e.stderr)) throw e;
  console.log("✓ okayed-mcp starts, and says which settings it needs");
}
rmSync(app, { recursive: true, force: true });
console.log(`\nReady in ${out}. Nothing was published.`);
