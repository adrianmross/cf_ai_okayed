// Builds okayed's shadcn registry, in two forms:
//
//   node packages/design/scripts/build-registry.mjs --repo              registry.json and registry/ at the repository's root
//   node packages/design/scripts/build-registry.mjs <out-dir> [base-url]  one JSON file per item, to serve from a site
//
// Reads registry.source.json. Components are written in this package with imports relative to it; the registry rewrites
// them to shadcn's aliases (@/components/ui, @/lib/utils, @/components/okayed, @/lib/okayed/engine and weave), and the theme is
// read from okayed.css. The first form is committed, so people can install straight from GitHub:
//   npx shadcn add adrianmross/okayed/approval-card
// The second is part of the web build: npx shadcn add <base-url>/approval-card.json
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = resolve(ROOT, "../..");
const source = JSON.parse(readFileSync(join(ROOT, "registry.source.json"), "utf8"));
const OWN = new Set(source.items.map((i) => i.name));

const SRC = join(ROOT, "src");

/** Where a file of this package lands in a shadcn app, relative to its root: src/okayed/x.tsx → components/okayed/x.tsx, src/ai/x.tsx → where AI Elements puts it. */
const target = (file) => `components/${relative(SRC, file).replace(/^ai\//, "ai-elements/")}`;

/** Component imports, from this package's layout to shadcn's aliases: relative paths resolve, then map by folder. */
function componentImports(code, file) {
  return code
    .replace(/from "(\.\.?\/[\w./-]+)"/g, (whole, spec) => {
      // A model another model uses is named with its extension, so Node can run it as it is. Apps do without.
      const to = relative(SRC, resolve(dirname(file), spec)).replace(/\.ts$/, "");
      if (to === "lib/utils") return 'from "@/lib/utils"';
      if (to.startsWith("ai/")) return `from "@/components/ai-elements/${to.slice(3)}"`;
      if (to.startsWith("ui/") || to.startsWith("okayed/")) return `from "@/components/${to}"`;
      return whole;
    })
    .replace(/from "@okayed\/engine"/g, 'from "@/lib/okayed/engine"')
    .replace(/from "@okayed\/weave"/g, 'from "@/lib/okayed/weave"');
}

/** The engine imports its own files with a .ts extension; most apps don't allow that. */
const libImports = (code) => code.replace(/from "\.\/([\w-]+)\.ts"/g, 'from "./$1"');

function files(item) {
  if (item.dir) {
    const dir = join(ROOT, item.dir);
    return readdirSync(dir)
      .filter((f) => f.endsWith(".ts"))
      .sort()
      .map((f) => ({ path: `${item.target}/${f}`, type: "registry:lib", target: `${item.target}/${f}`, content: libImports(readFileSync(join(dir, f), "utf8")) }));
  }
  return (item.files ?? []).map((p) => {
    const file = join(ROOT, p);
    const code = componentImports(readFileSync(file, "utf8"), file);
    // Next.js needs to be told they run in the browser. shadcn takes the line out again in apps that don't.
    const content = p.endsWith(".tsx") ? `"use client";\n\n${code}` : code;
    return { path: target(file), type: "registry:component", target: target(file), content };
  });
}

// ---------- the theme, from okayed.css ----------

/** A small CSS reader: blocks become { selector, decls, children }. Enough for okayed.css, not for any CSS. */
function parseCss(css) {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  let i = 0;
  function block() {
    const out = { decls: {}, children: [] };
    let buf = "";
    while (i < text.length) {
      const c = text[i++];
      if (c === "{") {
        const child = block();
        out.children.push({ selector: buf.trim().replace(/\s+/g, " "), ...child });
        buf = "";
      } else if (c === "}") {
        return out;
      } else if (c === ";") {
        const s = buf.trim();
        buf = "";
        const at = s.indexOf(":");
        if (s.startsWith("@")) continue; // @import, @custom-variant: the theme adds its own imports below
        if (at > 0) out.decls[s.slice(0, at).trim()] = s.slice(at + 1).trim();
      } else {
        buf += c;
      }
    }
    return out;
  }
  return block().children;
}

const strip = (decls, keep) => Object.fromEntries(Object.entries(decls).filter(([k]) => keep(k)).map(([k, v]) => [k.replace(/^--/, ""), v]));
/** Blocks as shadcn writes them, with what's nested in them (a @media inside a @layer) kept. */
const nested = (blocks) => Object.fromEntries(blocks.map((b) => [b.selector, { ...b.decls, ...nested(b.children) }]));

/** What okayed adds to a theme: its own colours and motion. The rest of okayed.css sets names every shadcn app already has. */
const OWN_VAR = /^--(allow|ask|deny|danger|seal|tile-|posture-)/;
const OWN_THEME = /^--(color-(allow|ask|deny|danger|seal)|animate-|ease-|shadow-(sheet|danger))/;

/**
 * okayed.css as registry items. "tokens" is what the components need, and changes nothing an app already has. "look" is
 * the rest: okayed's neutrals, accent, radius and fonts, for an app that wants to look like okayed.
 */
function theme(item) {
  const tree = parseCss(readFileSync(join(ROOT, item.css), "utf8"));
  const find = (sel) => tree.find((b) => b.selector === sel).decls;
  const own = item.part === "tokens";
  const keep = (k) => OWN_VAR.test(k) === own;
  const cssVars = {
    theme: strip(find("@theme inline"), (k) => (own ? OWN_THEME : /^--(font-(sans|mono)|radius-2xl)/).test(k)),
    light: strip(find(":root"), keep),
    dark: strip(find(".dark"), keep),
  };
  if (!own) return { cssVars, css: { '@import "@fontsource-variable/onest"': {}, '@import "@fontsource-variable/jetbrains-mono"': {} } };
  const css = {};
  for (const b of tree) {
    if (/^@(keyframes|media|supports)/.test(b.selector) || b.selector === "@layer components") css[b.selector] = nested(b.children);
    // Of the base layer, only okayed's own classes: an app that adds one card keeps its headings and text as they are.
    else if (b.selector === "@layer base") css[b.selector] = nested(b.children.filter((k) => k.selector.startsWith(".")));
  }
  return { cssVars, css };
}

// ---------- items ----------

/** Every registry item, whole. `dep` turns the name of one of okayed's own items into its address. */
function items(dep) {
  return source.items.map((item) => {
    const out = {
      name: item.name,
      type: item.type,
      title: item.title,
      description: item.description,
      ...(item.dependencies ? { dependencies: item.dependencies } : {}),
      ...(item.registryDependencies ? { registryDependencies: item.registryDependencies.map((n) => (OWN.has(n) ? dep(n) : n)) } : {}),
      ...(item.css ? theme(item) : { files: files(item) }),
    };
    const stray = (out.files ?? []).filter((f) => /from "(\.\.\/|@okayed\/)/.test(f.content) || (f.type === "registry:component" && /from "\.\//.test(f.content)));
    if (stray.length) throw new Error(`${item.name}: imports left unrewritten in ${stray.map((f) => f.path).join(", ")}`);
    return out;
  });
}

const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
const index = (list) => ({ $schema: "https://ui.shadcn.com/schema/registry.json", name: source.name, homepage: source.homepage, items: list });
const bare = ({ content, ...file }) => file;

/** The committed form, as path → content from the repository's root. Items name each other by GitHub address. */
export function repoRegistry() {
  const repo = new URL(source.homepage).pathname.slice(1);
  const out = new Map();
  const list = items((name) => `${repo}/${name}`).map((item) => {
    if (!item.files) return item;
    return {
      ...item,
      files: item.files.map((f) => {
        const path = `registry/${f.path}`;
        out.set(path, f.content);
        return { ...bare(f), path };
      }),
    };
  });
  out.set("registry.json", json(index(list)));
  return out;
}

/** The served form, as file name → content. Items name each other by URL. */
function servedRegistry(base) {
  const out = new Map();
  const list = items((name) => `${base}/${name}.json`);
  for (const item of list) out.set(`${item.name}.json`, json({ $schema: "https://ui.shadcn.com/schema/registry-item.json", ...item }));
  out.set("registry.json", json(index(list.map(({ cssVars, css, ...item }) => (item.files ? { ...item, files: item.files.map(bare) } : item)))));
  return out;
}

// ---------- write ----------

function write(dir, all) {
  for (const [path, content] of all) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === "--repo") {
    for (const dir of ["components", "lib"]) rmSync(join(REPO_ROOT, "registry", dir), { recursive: true, force: true });
    write(REPO_ROOT, repoRegistry());
    console.log(`okayed registry: ${source.items.length} items → registry.json and registry/`);
  } else {
    const out = resolve(process.argv[2] ?? join(ROOT, "dist/r"));
    const base = (process.argv[3] ?? process.env.OKAYED_REGISTRY_URL ?? "https://okayed.pages.dev/r").replace(/\/$/, "");
    write(out, servedRegistry(base));
    console.log(`okayed registry: ${source.items.length} items → ${out} (${base})`);
  }
}
