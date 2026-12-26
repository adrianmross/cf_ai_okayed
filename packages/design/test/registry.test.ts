import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error a plain script, without types
import { repoRegistry } from "../scripts/build-registry.mjs";

const ROOT = resolve(import.meta.dirname, "../../..");
const built = repoRegistry() as Map<string, string>;
const registry = JSON.parse(built.get("registry.json")!) as { items: { name: string; files?: { path: string; target: string }[]; registryDependencies?: string[] }[] };

const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));

describe("the registry people install from GitHub", () => {
  it("is up to date: run `pnpm registry` after changing a component, the engine or the theme", () => {
    const stale = [...built].filter(([path, content]) => !existsSync(join(ROOT, path)) || readFileSync(join(ROOT, path), "utf8") !== content).map(([path]) => path);
    expect(stale).toEqual([]);
    const extra = walk(join(ROOT, "registry")).map((f) => relative(ROOT, f)).filter((f) => f !== "registry/README.md" && !built.has(f));
    expect(extra).toEqual([]);
  });

  it("brings every file an item imports, itself or through what it depends on", () => {
    const byName = new Map(registry.items.map((i) => [i.name, i]));
    const reach = (name: string, seen = new Set<string>()): Set<string> => {
      if (seen.has(name)) return seen;
      seen.add(name);
      for (const d of byName.get(name)?.registryDependencies ?? []) reach(d.split("/").at(-1)!, seen);
      return seen;
    };
    const missing: string[] = [];
    for (const item of registry.items) {
      const names = reach(item.name);
      const targets = new Set([...names].flatMap((n) => byName.get(n)?.files?.map((f) => f.target.replace(/\.tsx?$/, "")) ?? []));
      for (const file of item.files ?? []) {
        for (const [, spec] of built.get(file.path)!.matchAll(/from "@\/([^"]+)"/g)) {
          if (spec === "lib/utils") continue;
          const ok = targets.has(spec!) || targets.has(`${spec}/index`) || (spec!.startsWith("components/ui/") && names.has(spec!.slice("components/ui/".length)));
          if (!ok) missing.push(`${item.name}: ${file.target} imports @/${spec}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });
});
