import type { LanguageModelV4, LanguageModelV4CallOptions, LanguageModelV4Prompt, LanguageModelV4StreamPart } from "@ai-sdk/provider";
import { CATALOG, extractAnchors, humanDuration, labelRes, type Anchors, type Facts, type Targets } from "@okayed/engine";
import { sha256Hex, type Grant, type NostrEvent } from "@okayed/grant";
import { tool, type ToolApprovalConfiguration, type ToolSet } from "ai";
import { z } from "zod";
import type { FactSource } from "./ports.ts";

/**
 * The demo assistant: a chat agent whose tools ask okayed before they "act". Nothing real happens: each tool
 * returns what it would have done and the receipt for the grant it used. The assistant is the agent `agent:assistant`.
 */

export const DEMO_AGENT = "agent:assistant";
export const DEMO_OWNER = "adrianmross";

/** The demo's world, so words like "okayed" and "example" bind to exact targets. */
export const DEMO_TARGETS: Targets = {
  repos: ["adrianmross/okayed", "adrianmross/matrix", "adrianmross/pump"],
  prs: [],
  sites: [
    { host: "example.com", envs: ["production", "staging", "preview"] },
    { host: "buzz.dev", envs: ["production", "staging"] },
  ],
  agents: [DEMO_AGENT],
};

/** What the tools need from okayed, so the same tools run on Cloudflare and in tests. */
export interface DemoBackend {
  request(input: { act: string; res: string[]; why: string; ref: string }): Promise<{ status: "pending" | "approving" | "granted" | "denied" | "expired"; reason?: string; cardId?: string }>;
  byRef(ref: string): Promise<{ status: "pending" | "granted" | "denied" | "expired"; reason?: string; grant?: NostrEvent } | null>;
  use(event: NostrEvent, act: string, res: string): Promise<{ ok: true; left: number; receipt?: NostrEvent } | { ok: false; reason: string }>;
  proposePolicy(sentence: string): Promise<{ cardId: string; kind: string; sentence: string }>;
}

/** A stand-in head commit for a PR, stable per repo and number. */
export function demoHead(repo: string, number: number): string {
  return sha256Hex(`${repo}#${number}`).slice(0, 40);
}

const repoOf = (r: string) => (r.includes("/") ? r : `${DEMO_OWNER}/${r}`).toLowerCase();

// Each tool's input type differs; the table is read through this erased view.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnySpec = Spec<any>;

interface Spec<I> {
  description: string;
  input: z.ZodType<I>;
  act: string;
  res: (i: I) => string;
  why: (i: I) => string;
  done: (i: I) => string;
}

const SPECS = {
  read_repository: {
    description: "Read a GitHub repository (files, issues, pull requests).",
    input: z.object({ repo: z.string().describe("owner/name, e.g. adrianmross/okayed") }),
    act: "github.read",
    res: (i: { repo: string }) => `github:${repoOf(i.repo)}`,
    why: (i: { repo: string }) => `I want to read ${repoOf(i.repo)} to answer you.`,
    done: (i: { repo: string }) => `Read ${repoOf(i.repo)}: 12 open issues, 3 open pull requests.`,
  } satisfies Spec<{ repo: string }>,
  comment_on_pull_request: {
    description: "Post a comment on a GitHub pull request.",
    input: z.object({ repo: z.string(), number: z.coerce.number().int().positive(), comment: z.string().max(500) }),
    act: "github.pr.comment",
    res: (i: { repo: string; number: number }) => `github:${repoOf(i.repo)}/pull/${i.number}`,
    why: (i: { comment: string }) => `I want to comment “${i.comment.slice(0, 80)}”.`,
    done: (i: { repo: string; number: number }) => `Commented on PR #${i.number} in ${repoOf(i.repo)}.`,
  } satisfies Spec<{ repo: string; number: number; comment: string }>,
  merge_pull_request: {
    description: "Merge a GitHub pull request at its current head commit.",
    input: z.object({ repo: z.string(), number: z.coerce.number().int().positive() }),
    act: "github.pr.merge",
    res: (i: { repo: string; number: number }) => `github:${repoOf(i.repo)}/pull/${i.number}@${demoHead(repoOf(i.repo), i.number)}`,
    why: (i: { number: number }) => `Checks are green on #${i.number}, so it's ready to merge.`,
    done: (i: { repo: string; number: number }) => `Merged PR #${i.number} into ${repoOf(i.repo)} at ${demoHead(repoOf(i.repo), i.number).slice(0, 7)}.`,
  } satisfies Spec<{ repo: string; number: number }>,
  deploy_site: {
    description: "Deploy a website to an environment.",
    input: z.object({
      site: z.string().describe("host, e.g. example.com"),
      // People say "prod" and "stage"; the model passes their word along.
      environment: z.preprocess((v) => (typeof v === "string" ? ({ prod: "production", stage: "staging" }[v.toLowerCase()] ?? v.toLowerCase()) : v), z.enum(["production", "staging", "preview"])),
    }),
    act: "site.deploy",
    res: (i: { site: string; environment: string }) => `site:${i.site.toLowerCase()}/${i.environment}`,
    why: (i: { environment: string }) => `I want to ship the latest build to ${i.environment}.`,
    done: (i: { site: string; environment: string }) => `Deployed ${i.site} to ${i.environment}.`,
  } satisfies Spec<{ site: string; environment: string }>,
  buy: {
    description: "Buy something with the saved card, up to an amount in US dollars.",
    input: z.object({ item: z.string(), amount_usd: z.coerce.number().positive().max(10000) }),
    act: "spend.money",
    res: (i: { amount_usd: number }) => `money:card-1/USD/${Math.ceil(i.amount_usd)}`,
    why: (i: { item: string }) => `I want to buy ${i.item} for you.`,
    done: (i: { item: string; amount_usd: number }) => `Bought ${i.item} for $${i.amount_usd}.`,
  } satisfies Spec<{ item: string; amount_usd: number }>,
};

type SpecName = keyof typeof SPECS;
const isSpec = (n: string): n is SpecName => n in SPECS;

async function waitForGrant(b: DemoBackend, ref: string, seconds: number) {
  const until = Date.now() + seconds * 1000;
  for (;;) {
    const st = await b.byRef(ref);
    if (!st || st.status !== "pending" || Date.now() >= until) return st;
    await new Promise((r) => setTimeout(r, 250));
  }
}

/** What the demo's pretend GitHub says: checks are green, and every pull request is small and reviewed. */
export const demoFacts: FactSource = async ({ names }) => {
  const all: Facts = { "checks.pass": true, "pr.author": "adrianmross", "pr.files": 4, "pr.lines": 120, "pr.approvals": 1, "pr.base": "main", "pr.labels": [], "pr.draft": false };
  return Object.fromEntries(names.filter((n) => n in all).map((n) => [n, all[n]]));
};

/** The tools, and the approval rule that hands every call to okayed. */
export function demoTools(b: DemoBackend): { tools: ToolSet; toolApproval: ToolApprovalConfiguration<ToolSet, unknown> } {
  const tools: ToolSet = {};
  for (const [name, spec] of Object.entries(SPECS) as unknown as [SpecName, AnySpec][]) {
    tools[name] = tool({
      description: `${spec.description} Simulated: nothing real happens. okayed decides whether it may run.`,
      inputSchema: spec.input,
      execute: async (input: unknown, { toolCallId }) => {
        // The approval the chat recorded isn't trusted on its own: the grant must exist, and using it spends it.
        const st = await waitForGrant(b, toolCallId, 10);
        if (!st || st.status !== "granted" || !st.grant) return { done: false, reason: st?.reason ?? "there is no grant for this" };
        const g = JSON.parse(st.grant.content) as Grant;
        const used = await b.use(st.grant, spec.act, spec.res(input));
        if (!used.ok) return { done: false, reason: used.reason };
        return {
          done: true,
          simulated: true,
          summary: spec.done(input),
          grant: g.id,
          approvedBy: g.assurance.method === "policy" ? `your rules (${(g.assurance.policy ?? []).join(", ")})` : g.assurance.method === "webauthn" ? "you, with a passkey" : "you",
          receipt: used.receipt?.id,
          left: used.left,
        };
      },
    });
  }
  tools.propose_policy = tool({
    description: "Suggest a rule in the person's words, e.g. 'always allow merges in okayed for 2 weeks'. The person reviews and adds it; you can't change their rules yourself.",
    inputSchema: z.object({ sentence: z.string().max(400) }),
    execute: async ({ sentence }: { sentence: string }) => {
      // "A rule for a new repo" names no repo, and drafting it anyway made one up. Ask instead.
      if (/\b(?:repo|repository|pull requests?|prs?|merges?)\b/i.test(sentence) && !/\b(?:any|every|all)\b/i.test(sentence) && !extractAnchors(sentence, DEMO_TARGETS).repos.length) {
        return { proposed: false, reason: "it doesn't say which repo; ask the person which one" };
      }
      const card = await b.proposePolicy(sentence);
      return { proposed: card.kind === "policy", card: card.cardId, summary: card.sentence };
    },
  });

  const toolApproval: ToolApprovalConfiguration<ToolSet, unknown> = async ({ toolCall }) => {
    if (!isSpec(toolCall.toolName)) return "not-applicable";
    const spec = SPECS[toolCall.toolName] as unknown as AnySpec;
    const parsed = spec.input.safeParse(toolCall.input);
    if (!parsed.success) return { type: "denied", reason: "the request wasn't well formed" };
    const r = await b.request({ act: spec.act, res: [spec.res(parsed.data)], why: spec.why(parsed.data), ref: toolCall.toolCallId });
    if (r.status === "approving" || r.status === "granted") return { type: "approved", reason: "your rules allow this" };
    if (r.status === "pending") return { type: "user-approval", reason: "okayed is asking you" };
    return { type: "denied", reason: r.reason ?? "okayed refused this" };
  };
  return { tools, toolApproval };
}

const siteList = (word: "and" | "or") => new Intl.ListFormat("en", { type: word === "and" ? "conjunction" : "disjunction" }).format(DEMO_TARGETS.sites.map((s) => s.host));
const repoList = () => new Intl.ListFormat("en", { type: "disjunction" }).format(DEMO_TARGETS.repos);

/** `builtWith` is what the assistant says it is when asked: the model, and where it runs. */
export const demoSystem = (builtWith: string) => `You are a helpful engineering assistant in a demo of okayed, a service that turns a person's okay into an exact, signed, expiring permission.
You can read repositories, comment on and merge pull requests, deploy sites and buy things, but only through your tools. Every tool call is checked by okayed: the person's rules may allow it, ask the person (who allows it with a passkey), or block it. All actions are simulated.
Rules:
- When the person asks you to do one of those things, use the tool. Repos default to owner adrianmross.
- When something you need is missing or vague (which repo, which pull request, which site), ask for it in one short question instead of guessing.
- The sites you know are ${siteList("and")}. When the person asks to deploy anything else and doesn't give its full address, ask which site they mean. Never use a different site or repo from the one they named.
- Greetings, small talk and questions about you or okayed get a friendly one-sentence answer in words, with no tool. Say hello back and ask what they'd like to do; never act on a greeting. If asked how you were built: ${builtWith}, with okayed checking each tool call.
- For something you have no tool for, say so and name what you can do instead.
- Never claim something happened unless the tool result says done: true. If a tool was refused, failed or wasn't approved, say so plainly, with the reason if you have one, and don't retry.
- Call propose_policy only when the person describes a rule for a specific target ("always allow merges in okayed for two weeks", "never deploy example.com to production"), with their sentence.
Keep replies to one short sentence: the chat already shows each action, how it was allowed and its receipt, so don't repeat those.`;

export const DEMO_SYSTEM = demoSystem("Llama 3.3 on Cloudflare Workers AI, running as a Cloudflare Agent");

// ---------- a scripted model, for running without Workers AI ----------

const POLICY_WORDS = /\b(?:auto[- ]?approve|always|never|ask me|from now on|don't ask|without asking|whenever|let (?:assistant|it|them) \w+ (?:anything|any|all|every))\b|\bup to \d+ \w+|\bfor (?:\d+|a|one|two) (?:days?|weeks?)\b/i;

function textOf(m: LanguageModelV4Prompt[number] | undefined): string {
  if (m?.role !== "user" && m?.role !== "assistant") return "";
  return m.content.map((c) => (c.type === "text" ? c.text : "")).join("");
}

/** An ask that may still miss something. `question` is what the assistant says to get it. */
type Draft =
  | { tool: "read_repository"; repo?: string }
  | { tool: "merge_pull_request"; repo?: string; number?: number }
  | { tool: "comment_on_pull_request"; repo?: string; number?: number; comment: string }
  | { tool: "deploy_site"; site?: string; environment?: string }
  | { tool: "buy"; item?: string; amount_usd?: number };

type Step = { text: string; open?: Draft } | { tool: string; input: Record<string, unknown> };

const HELLO = /\b(?:hi|hello|hey|help|what can you)\b/i;
const CANCEL = /^\s*(?:no|nope|nah|never ?mind|cancel|stop|forget (?:it|that)|don't|nothing)\b(?:[\s,]+(?:thanks|thank you|please|it|that))*[\s.!]*$/i;
const FALLBACK = "I can read repos, comment on and merge pull requests, deploy sites, and buy things. Each one goes through okayed first. What should I do?";

const MONEY = /\$\s?(\d[\d,]*(?:\.\d+)?)|\b(\d[\d,]*(?:\.\d+)?)\s?(?:usd|dollars?|bucks)\b/i;
const PRICE = new RegExp(`(?:[\\s,(-]+(?:for|of|at|under|about|around|up to|max|costs?))*[\\s,(-]*(?:${MONEY.source})\\)?`, "i");

function amountIn(said: string): number | undefined {
  const m = MONEY.exec(said);
  const n = Number((m?.[1] ?? m?.[2])?.replace(/,/g, ""));
  return n > 0 ? n : undefined;
}

/** "my burger, please" is "burger"; "it" and "something" name nothing. */
function itemName(words: string): string | undefined {
  const item = words
    .replace(/[\s,]+(?:please|thanks|now)\b/gi, "")
    .replace(/^[\s,]*(?:(?:an?|the|my|our|some)\s+)?/i, "")
    .replace(/[\s.,!?]+$/, "");
  return item && !/^(?:it|this|that|something|stuff|things?)$/i.test(item) ? item : undefined;
}

/** What to buy: "buy me a coffee", "pay for my burger of $10", "pay $10 for lunch", "spend $10 on lunch". */
function itemIn(said: string): string | undefined {
  const m = /\b(?:buy|purchase|pay|spend)\b(?:\s+(?:me|us)\b)?(?:\s+(?:for|on)\b)?(.*)$/i.exec(said.replace(PRICE, " ").replace(/\s+/g, " "));
  return m ? itemName(m[1]!) : undefined;
}

/**
 * The one site a message names, if it names exactly one. "shop.buzz.dev" also reads as "buzz.dev", so the longer
 * address wins. Two sites, or none that's known, is for the person to settle.
 */
function siteIn(a: Anchors): string | undefined {
  const sites = a.sites.filter((s) => !a.sites.some((other) => other !== s && other.endsWith(s)));
  return sites.length === 1 ? sites[0] : undefined;
}

// Words that can stand where a repo's name would, but aren't one: "in a minute", "on friday", "the open pull request".
const NOT_A_REPO = new Set(
  ("a an the my our your this that it its these those any all every some new open next last latest first oldest newest and or if when once then please now today tomorrow tonight " +
    "minute minutes hour hours day days week weeks moment time bit monday tuesday wednesday thursday friday saturday sunday " +
    "pr prs pull request requests issue issues number repo repos repository repositories github code file files readme branch main it's is are me us in on from of into to at for with as by " +
    "merge merging comment commenting read reading view look go ahead behalf green production staging preview").split(" "),
);
const REPO_SPOTS = [
  // "in widgets", "from the widgets repo"
  /\b(?:in|on|from|of|into)\s+(?:(?:the|my|our)\s+)?([a-z][\w.-]*)/g,
  // "widgets#5", "merge widgets 5", "the widgets pull request"
  /(?<![\w/.-])([a-z][\w.-]*)(?:\s*#\d|\s+(?:prs?|pull requests?|repo|repository)\b)/g,
  /\bmerg(?:e|ing)\s+([a-z][\w.-]*)\s+\d/g,
  // "read widgets", "look at my widgets"
  /\b(?:read|view|look at|browse|inspect|clone|fetch)\s+(?:(?:the|my|our)\s+)?([a-z][\w.-]*)/g,
];

/** The repo a message names: "unknown" when it names one the demo doesn't have, or several; undefined when it names none. */
function repoIn(said: string): string | undefined {
  const { repos } = extractAnchors(said, DEMO_TARGETS);
  if (repos.length) return repos.length === 1 ? repos[0] : "unknown";
  const words = said.toLowerCase();
  const named = REPO_SPOTS.some((re) => [...words.matchAll(re)].some((m) => !NOT_A_REPO.has(m[1]!.replace(/[.-]+$/, ""))));
  return named ? "unknown" : undefined;
}

/** The words before a comment's own text, so what the comment says isn't read as the ask. */
const COMMENT_TEXT = /(?:\bsaying|\bthat says|:)\s*["“]?([^"”]+)["”]?$/i;
const askPart = (said: string) => said.replace(COMMENT_TEXT, " ");

/** Runs a draft that has everything, or asks for the first thing it misses. */
function stepFor(d: Draft): Step {
  const { tool, ...input } = d;
  if (d.tool === "read_repository" && !d.repo) return { text: `Which repo should I read: ${repoList()}?`, open: d };
  if ((d.tool === "merge_pull_request" || d.tool === "comment_on_pull_request") && !d.repo) return { text: `Which repo is the pull request in: ${repoList()}?`, open: d };
  if (d.tool === "merge_pull_request" && !d.number) return { text: `Which pull request in ${d.repo} should I merge?`, open: d };
  if (d.tool === "comment_on_pull_request" && !d.number) return { text: "Which pull request should I comment on?", open: d };
  if (d.tool === "deploy_site" && !d.site) return { text: `Which site should I deploy: ${siteList("or")}?`, open: d };
  if (d.tool === "deploy_site" && !d.environment) return { text: `Deploy ${d.site} to production, staging or preview?`, open: d };
  if (d.tool === "buy" && !d.item) return { text: "What should I buy?", open: d };
  if (d.tool === "buy" && !d.amount_usd) return { text: "How much may I spend?", open: d };
  return { tool, input };
}

const DEPLOY_IT = /\b(?:deploy|ship|publish|release|push)\s+(?:(?:it|that|this|the site)\s+)?(?:live|to|on|in)\b/i;

/** Fills what `open` misses from a reply like "$10", "#182" or "staging". Null when the reply doesn't answer it. */
function answer(open: Draft, said: string): Draft | null {
  const a = extractAnchors(said, DEMO_TARGETS);
  // Another ask, not an answer. "Spend $10" repeats this one's verb, so it still counts.
  if (a.negatedActs.length || a.acts.some((x) => x !== SPECS[open.tool].act)) return null;
  if (open.tool === "buy") {
    if (open.item) {
      const bare = /^\s*(?:(?:up to|about|around|max|it's|it was)\s+)?(\d[\d,]*(?:\.\d+)?)(?:\s+(?:max|please))?[\s.!]*$/i.exec(said)?.[1];
      const amount_usd = amountIn(said) ?? Number(bare?.replace(/,/g, ""));
      // "Buy a coffee for $4" is a new purchase, not the price of this one.
      return amount_usd > 0 && !(a.acts.length && itemIn(said)) ? { ...open, amount_usd } : null;
    }
    if (POLICY_WORDS.test(said) || HELLO.test(said) || /\?\s*$/.test(said)) return null;
    const item = a.acts.length ? itemIn(said) : itemName(said.replace(PRICE, " "));
    const amount_usd = amountIn(said) ?? open.amount_usd;
    return item ? { ...open, item, ...(amount_usd ? { amount_usd } : {}) } : null;
  }
  if (POLICY_WORDS.test(said)) return null;
  if (open.tool === "deploy_site") {
    const site = siteIn(a);
    // "Deploy okayed to staging" is about something else, so it can't settle where this site goes. "Deploy it to staging" can.
    const another = a.sites.length > 0 || a.repos.length > 0 || (a.acts.length > 0 && !DEPLOY_IT.test(said));
    if (!site && open.site && another) return null;
    const environment = a.envs[0] ?? open.environment;
    if (!site && !a.envs.length) return null;
    return { ...open, ...(site ? { site } : {}), ...(environment ? { environment } : {}) };
  }
  // A bare number counts only when it's the whole reply: "in 5 minutes" is not PR #5.
  const number = a.prNumbers[0] ?? Number(/^\s*(?:(?:number|it's|the)\s+)*(\d{1,9})(?:\s+(?:in|on|from)\s+\S+)?(?:\s+please)?[\s.!]*$/i.exec(said)?.[1]);
  const named = repoIn(askPart(said));
  if (open.tool === "read_repository") return named && named !== "unknown" ? { ...open, repo: named } : null;
  if (!(number > 0) && (!named || named === "unknown")) return null;
  const { repo: before, ...rest } = open;
  const repo = named === "unknown" ? undefined : (named ?? before);
  return { ...rest, ...(repo ? { repo } : {}), ...(number > 0 ? { number } : {}) };
}

/** Reads the person's messages in order, so a reply to the assistant's question completes the ask it was about. */
function readConversation(prompt: LanguageModelV4Prompt): Step {
  let step: Step = { text: FALLBACK };
  let open: Draft | undefined;
  prompt.forEach((m, i) => {
    if (m.role !== "user") return;
    step = read(textOf(m), open);
    // The question is open only if the assistant really asked it, and only for the next message.
    open = "text" in step && step.open && textOf(prompt[i + 1]) === step.text ? step.open : undefined;
  });
  return step;
}

/** What the scripted assistant does next: call a tool for the person's ask, or report the tool's result. */
export function scriptedStep(prompt: LanguageModelV4Prompt): Step {
  const last = prompt[prompt.length - 1];
  if (last?.role === "tool") {
    const results = last.content.filter((c) => c.type === "tool-result");
    const r = results[results.length - 1];
    if (!r) return { text: "Okay." };
    const out = r.output;
    if (out.type === "execution-denied") return { text: `Okay, I won't. ${out.reason ? `(${out.reason.replace(/\.$/, "")}.)` : ""}`.trim() };
    // Denials can also arrive as text, depending on how the transcript was converted.
    if ((out.type === "error-text" || out.type === "text") && /denied|declined|not approved|said no/i.test(out.value)) return { text: "Okay, I won't." };
    if (out.type === "error-text") return { text: `I couldn't: ${out.value}` };
    if (out.type === "json" && out.value && typeof out.value === "object") {
      const v = out.value as Record<string, unknown>;
      if (v.done === true) return { text: `${v.summary}` };
      if (v.done === false) return { text: `I couldn't: ${v.reason}.` };
      if ("proposed" in v) return { text: v.proposed ? `Here's the rule I'd add: ${v.summary} Add it if it looks right.` : `${v.summary}` };
    }
    return { text: "That didn't work." };
  }
  return readConversation(prompt);
}

/** What one message asks for, given the question it may be answering. */
function read(said: string, open?: Draft): Step {
  if (open) {
    if (CANCEL.test(said)) return { text: "Okay, I won't." };
    const filled = answer(open, said);
    if (filled) return stepFor(filled);
  }
  if (POLICY_WORDS.test(said)) return { tool: "propose_policy", input: { sentence: said } };
  const a = extractAnchors(said, DEMO_TARGETS);
  // With no repo named, the demo means its own. One it doesn't know is never swapped for that.
  const named = repoIn(askPart(said)) ?? "adrianmross/okayed";
  const repo = named === "unknown" ? {} : { repo: named };
  const number = a.prNumbers[0];
  if (a.negatedActs.length && !a.acts.length) return { text: "Got it, I won't." };
  if (a.acts.includes("github.pr.merge")) return stepFor({ tool: "merge_pull_request", ...repo, ...(number ? { number } : {}) });
  if (a.acts.includes("github.pr.comment")) {
    const comment = COMMENT_TEXT.exec(said)?.[1] ?? "Looks good to me.";
    return stepFor({ tool: "comment_on_pull_request", ...repo, comment, ...(number ? { number } : {}) });
  }
  if (a.acts.includes("site.deploy")) {
    const site = siteIn(a);
    const env = a.envs[0];
    return stepFor({ tool: "deploy_site", ...(site ? { site } : {}), ...(env ? { environment: env } : {}) });
  }
  if (a.acts.includes("spend.money")) {
    const item = itemIn(said);
    const amount_usd = amountIn(said);
    return stepFor({ tool: "buy", ...(item ? { item } : {}), ...(amount_usd ? { amount_usd } : {}) });
  }
  if (a.acts.includes("github.read")) return stepFor({ tool: "read_repository", ...repo });
  if (HELLO.test(said)) {
    return { text: "Hi! Ask me to merge a pull request, deploy a site, comment, or buy something. Your rules decide whether each one is allowed, asks you, or is blocked." };
  }
  // Not an answer and not a new ask: ask again rather than drop what the person wanted.
  return open ? stepFor(open) : { text: FALLBACK };
}

const ZERO_USAGE = { inputTokens: { total: 0, noCache: 0, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 0, text: 0, reasoning: 0 } };

/** A deterministic stand-in for the language model: reads intent with okayed's own anchors, no network needed. */
export function scriptedModel(): LanguageModelV4 {
  let calls = 0;
  return {
    specificationVersion: "v4",
    provider: "okayed",
    modelId: "scripted-assistant",
    supportedUrls: {},
    async doGenerate() {
      throw new Error("the scripted model only streams");
    },
    async doStream(options: LanguageModelV4CallOptions) {
      const step = scriptedStep(options.prompt);
      const parts: LanguageModelV4StreamPart[] = [{ type: "stream-start", warnings: [] }];
      if ("text" in step) {
        const id = `t${++calls}`;
        parts.push({ type: "text-start", id });
        for (const w of step.text.split(/(?<= )/)) parts.push({ type: "text-delta", id, delta: w });
        parts.push({ type: "text-end", id }, { type: "finish", usage: ZERO_USAGE, finishReason: { unified: "stop", raw: "stop" } });
      } else {
        parts.push(
          { type: "tool-call", toolCallId: `call_${Date.now().toString(36)}${(++calls).toString(36)}`, toolName: step.tool, input: JSON.stringify(step.input) },
          { type: "finish", usage: ZERO_USAGE, finishReason: { unified: "tool-calls", raw: "tool_calls" } },
        );
      }
      const stream = new ReadableStream<LanguageModelV4StreamPart>({
        async start(c) {
          for (const p of parts) {
            c.enqueue(p);
            if (p.type === "text-delta") await new Promise((r) => setTimeout(r, 12));
          }
          c.close();
        },
      });
      return { stream };
    },
  };
}

/** A one-line description of a request, for logs and transcripts. */
export function describeAsk(act: string, res: string[]): string {
  return `${CATALOG[act]?.verb ?? act} ${res.map(labelRes).join(", ")}`;
}

export { humanDuration };
