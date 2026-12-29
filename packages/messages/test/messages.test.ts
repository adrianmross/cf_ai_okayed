import { describe, expect, it } from "vitest";
import { apns, askFrom, clean, discord, email, github, notification, several, slack, speech, teams, terminal, text, wordsOf, type Ask } from "../src/index.ts";

const deploy = askFrom({ id: "c1", agent: "agent:assistant", act: "site.deploy", res: ["site:example.com/production"], uses: 1, ttl: 1800, risk: "high", why: "The fix is ready.", url: "https://okayed.example/activity" });
const ALL = { apns, notification, slack, discord, teams, github, email, text, terminal, speech } as const;
const flat = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v));

describe("an ask, in words", () => {
  it("comes from exactly what would be allowed", () => {
    expect(deploy).toMatchObject({ agent: "Assistant", question: "Deploy example.com to production?", high: true, limits: "Once, within 30 minutes" });
    expect(askFrom({ id: "c2", agent: "agent:assistant", act: "spend.money", res: ["money:card-1/USD/12"], uses: 1, ttl: 900, risk: "critical", buying: "example.org", url: deploy.url }).question).toBe("Pay $12.00 for example.org?");
  });

  it("gathers several into one, with no single no for all of them", () => {
    const three = several([deploy, { ...deploy, id: "c2", question: "Merge PR #182?" }], deploy.url);
    expect(three.items).toEqual(["Deploy example.com to production", "Merge PR #182"]);
    expect(wordsOf(three).deny).toBe(false);
    for (const [name, write] of Object.entries(ALL)) expect(flat(write(three)), name).toContain(name === "speech" ? "pull request 182" : "Merge PR #182");
    expect(flat(slack(three))).not.toContain("okayed.deny");
  });
});

it("lists ten of many, and counts the rest", () => {
  const w = wordsOf(several(Array.from({ length: 14 }, () => deploy), deploy.url));
  expect(w.items).toHaveLength(11);
  expect(w.items.at(-1)).toBe("and 4 more");
});

describe.each(Object.entries(ALL))("%s", (name, write) => {
  it("asks the question", () => expect(flat(write(deploy))).toContain("Deploy example.com to production?"));

  it("gives nothing away when it's private", () => {
    const out = flat(write(deploy, { detail: "private" }));
    expect(out).toContain("Assistant needs your okay");
    expect(out).not.toMatch(/example\.com|deploy|risk|fix is ready/i);
  });

  it("leaves nothing to press once it's answered", () => {
    const out = flat(write(deploy, { outcome: "denied" }));
    expect(out.toLowerCase()).toContain("not allowed");
    expect(out).not.toMatch(/Review|Don't allow/);
  });

  it("never offers to allow it on the spot", () => expect(flat(write(deploy))).not.toMatch(/"(title|text|label)":"Allow"/));

  it("refuses a link that isn't a web address", () => {
    if (name === "terminal" || name === "speech") return;
    expect(() => write({ ...deploy, url: "javascript:alert(1)" })).toThrow();
  });
});

describe("what an agent writes stays words", () => {
  const bad: Ask = { ...deploy, reason: "\u001b[2J<b>hi</b> <!channel> @everyone [ok](https://evil.example) \u202eexe" };
  it("drops control and reordering characters, and keeps to a length", () => {
    expect(clean("a\u001b[31m\nb\u202ec")).toBe("a [31m bc");
    expect([...clean("é".repeat(500))]).toHaveLength(300);
    expect(terminal(bad)).not.toMatch(/\u001b|\u202e/);
  });
  it("is escaped where the place reads markup", () => {
    expect(email(bad).html).toContain("&lt;b&gt;hi");
    expect(github(bad)).toContain("\\[ok\\]\\(");
    expect(github(bad)).not.toContain("@everyone");
    expect(discord(bad).allowed_mentions.parse).toEqual([]);
    expect(JSON.stringify(slack(bad).blocks)).not.toContain("mrkdwn");
  });
});

it("an email has one link, so a scanner can't answer", () => {
  expect(email(deploy).html.match(/href=/g)).toHaveLength(1);
});

it("a terminal can say it on one line, and keeps the keys when it's cut", () => {
  expect(terminal(deploy, { line: true, mark: "⠋", width: 80 })).toBe("⠋ Deploy example.com to production?  high risk  r review  n no");
  const cut = terminal(deploy, { line: true, width: 50 });
  expect([...cut].length).toBeLessThanOrEqual(50);
  expect(cut).toMatch(/…  high risk  r\/n$/);
  expect(terminal(deploy, { line: true, detail: "private" })).not.toContain("high risk");
});

it("a terminal wraps to its width", () => {
  for (const l of terminal({ ...deploy, reason: "word ".repeat(50) }, { width: 40 }).split("\n")) expect(l.length).toBeLessThanOrEqual(40);
});
