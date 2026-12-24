import { decide, personalLayer } from "@okayed/engine";
import { describe, expect, it } from "vitest";
import { FULL_SCOPE, accessLimit, accessScopes, actionsFor, approvedAccess, requestedAccess } from "../src/index.ts";

const NOW = 1_761_735_600;

describe("access scopes for okayed's own OAuth clients", () => {
  it("offer full access, each action and each pack, without repeats", () => {
    const all = accessScopes();
    expect(all[0]).toBe(FULL_SCOPE);
    expect(all).toEqual(expect.arrayContaining(["github.read", "github.pr.merge", "site.deploy", "spend.money", "github.*"]));
    expect(new Set(all).size).toBe(all.length);
  });

  it("read a request: none is full, unknown ones are dropped, and only unknown ones is refused", () => {
    expect(requestedAccess([])).toEqual(["okayed"]);
    expect(requestedAccess(["openid", "offline_access"])).toEqual(["okayed"]);
    expect(requestedAccess(["github.read", "okayed"])).toEqual(["okayed"]);
    expect(requestedAccess(["github.read", "github.read", "nope"])).toEqual(["github.read"]);
    expect(requestedAccess(["github.raed"])).toBeNull();
    expect(requestedAccess(["*"])).toBeNull();
  });

  it("list the actions a scope covers", () => {
    expect(actionsFor(["github.read"])).toEqual(["github.read"]);
    expect(actionsFor(["github.*"])).toEqual(["github.read", "github.pr.comment", "github.pr.merge"]);
    expect(actionsFor(["okayed"])).toContain("spend.money");
  });

  it("let the person narrow a request but never widen it", () => {
    expect(approvedAccess(["okayed"], ["github.read"])).toEqual(["github.read"]);
    expect(approvedAccess(["github.*"], ["github.read", "site.deploy"])).toEqual(["github.read"]);
    expect(approvedAccess(["github.read"], ["okayed", "github.*", "github.pr.merge"])).toBeNull();
    expect(approvedAccess(["okayed"], ["okayed", "github.read"])).toEqual(["okayed"]);
    expect(approvedAccess(["okayed"], [])).toBeNull();
  });

  it("limit only that agent, above even a rule that allows everything", () => {
    expect(accessLimit(["okayed"], "agent:a", "x")).toBeNull();
    const limit = accessLimit(["github.read"], "agent:a", "the access you gave agent:a")!;
    const policy = { layers: [limit, personalLayer([{ id: "all", effect: "allow" as const, act: "*" }])] };
    const verdict = (act: string, res: string, agent: string) => decide(policy, act, res, NOW, { agent }).verdict;
    expect(verdict("github.read", "github:acme/web", "agent:a")).toBe("allow");
    expect(verdict("site.deploy", "site:acme.dev/staging", "agent:a")).toBe("deny");
    expect(verdict("site.deploy", "site:acme.dev/staging", "agent:b")).toBe("allow");
    // The scope leaves it to the person: with no rule of theirs, a read still asks.
    expect(decide({ layers: [limit, personalLayer([])] }, "github.read", "github:acme/web", NOW, { agent: "agent:a" }).verdict).toBe("ask");
  });
});
