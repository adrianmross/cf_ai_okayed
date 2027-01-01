import { describe, expect, it } from "vitest";
import { CATALOG, canonRes, fitsAction, isPattern, matchAct, matchRes, parseRes, wildcard } from "../src/index.ts";
import { SHA } from "./fixtures.ts";

describe("resources", () => {
  it("parses and canonicalizes exact forms", () => {
    expect(parseRes("github:AdrianMRoss/Okayed")).toEqual({ kind: "github.repo", owner: "adrianmross", repo: "okayed" });
    expect(canonRes(`github:a/b/pull/12@${SHA.toUpperCase()}`)).toBe(`github:a/b/pull/12@${SHA}`);
    expect(parseRes("site:example.com/production")).toEqual({ kind: "site", host: "example.com", env: "production" });
    expect(parseRes("money:card-1/USD/20")).toEqual({ kind: "money", account: "card-1", currency: "USD", max: 20 });
  });

  it("rejects patterns, junk and near-misses", () => {
    for (const bad of ["github:*/*", "github:a/b/pull/0", "github:a/b/pull/1@abc", "site:x", "github:a/b/../c", "", "github: a/b", "github:a/b/pull/12@" + SHA + "x"]) {
      expect(parseRes(bad), bad).toBeNull();
    }
    expect(isPattern("github:a/**")).toBe(true);
  });

  it("matches patterns by segment", () => {
    expect(matchRes("github:adrianmross/**", `github:adrianmross/okayed/pull/1@${SHA}`)).toBe(true);
    expect(matchRes("github:adrianmross/*", "github:adrianmross/okayed")).toBe(true);
    expect(matchRes("github:adrianmross/*", `github:adrianmross/okayed/pull/1@${SHA}`)).toBe(false);
    expect(matchRes("github:adrianmross/**", "github:adrianmrossx/okayed")).toBe(false);
    expect(matchRes("github:adrianmross/matrix/**", "github:adrianmross/matrix")).toBe(true);
    expect(matchRes("github:adrianmross/matrix/**", "github:adrianmross/matrixx")).toBe(false);
    expect(matchRes("site:*/staging", "site:example.com/production")).toBe(false);
    expect(matchRes(undefined, "anything-at-all")).toBe(true);
  });

  it("matches action patterns", () => {
    expect(matchAct("github.*", "github.pr.merge")).toBe(true);
    expect(matchAct("github.read", "github.read")).toBe(true);
    expect(matchAct("github.read", "github.readwrite")).toBe(false);
    expect(matchAct("github.*", "githubx.read")).toBe(false);
  });

  it("requires merges to pin a commit", () => {
    expect(fitsAction("github.pr.merge", "github:a/b/pull/1")).toBe(false);
    expect(fitsAction("github.pr.merge", `github:a/b/pull/1@${SHA}`)).toBe(true);
    expect(fitsAction("site.deploy", "github:a/b")).toBe(false);
  });
});

describe("patterns and addresses from strangers", () => {
  /** What a pattern means, as the regular expression it used to become. */
  const regex = (p: string, one: string) => new RegExp(`^${p.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*\*/g, "\0").replace(/\*/g, one).replace(/\0/g, ".*")}$`);

  it("match as their regular expressions would", () => {
    let seed = 7;
    const pick = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const make = (from: string, max: number) => Array.from({ length: pick(max) }, () => from[pick(from.length)]).join("");
    let yes = 0;
    for (let i = 0; i < 20_000; i++) {
      const [p, t] = [make("ab/@.**", 9), make("aab/@.\n", 9)];
      const fits = wildcard(p, t, (c) => c !== "/" && c !== "@");
      expect(fits, JSON.stringify([p, t])).toBe(regex(p, "[^/@]*").test(t) && !t.includes("\n"));
      if (fits) yes++;
    }
    expect(yes).toBeGreaterThan(500);
  });

  it("are read in no time, however they're built", () => {
    const start = performance.now();
    for (const n of [30, 100, 145]) expect(parseRes(`site:${"a.".repeat(n)}a!`)).toBeNull();
    expect(matchRes(`site:${"*a".repeat(60)}/x`, `site:${"a".repeat(250)}/production`)).toBe(false);
    expect(matchAct("*a".repeat(200), "site.deploy")).toBe(false);
    expect(wildcard("*a".repeat(150) + "b", "a".repeat(5000))).toBe(false);
    expect(performance.now() - start).toBeLessThan(1000);
    expect(canonRes("site:a.b-c..d/staging")).toBe("site:a.b-c..d/staging");
  });

  it("find no action by the name of something every object has", () => {
    for (const name of ["constructor", "toString", "__proto__"]) expect(CATALOG[name]).toBeUndefined();
  });
});
