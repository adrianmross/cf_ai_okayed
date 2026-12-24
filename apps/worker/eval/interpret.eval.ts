import { HeuristicDrafter } from "@okayed/core";
import { expect, it } from "vitest";
import { getPlatformProxy, unstable_readConfig } from "wrangler";
import { drafterFor, env, report, runCount, score, specs } from "../../../packages/core/test/interpret.score.ts";
import { WorkersAIDrafter } from "../src/adapters.ts";

/**
 * Scores the model okayed deploys with beside the heuristic it falls back to. It uses the Worker's own drafter over
 * the Workers AI binding, so the prompt, JSON mode and token limit are the deployed ones, and wrangler's login is
 * the only credential:
 *
 *   pnpm --filter @okayed/worker exec wrangler login
 *   pnpm eval:interpret
 *
 * EVAL_MODELS picks other models (`workers-ai:<model>`, or any provider in interpret.score.ts); EVAL_RUNS, how many
 * times each runs. EVAL_RAW=1 also prints what each Workers AI model sent back, word for word: a reply that leaves
 * out its intent is read as a grant, so the scores alone can't tell that apart from a wrong answer.
 */
const BINDING = "workers-ai:";

/** The binding, with each reply added to `raw` before the drafter parses it. */
function recording(ai: Ai, raw: string[]): Ai {
  const run = async (model: string, input: { messages: { content: string }[] }, options?: unknown) => {
    const out = (await ai.run(model as never, input as never, options as never)) as { response?: unknown };
    const said = /The person said: """([\s\S]*)"""$/.exec(input.messages.at(-1)?.content ?? "")?.[1];
    raw.push(`- “${said}” → ${JSON.stringify(out.response) ?? `no response field: ${JSON.stringify(out)}`}`);
    return out;
  };
  return { run } as unknown as Ai;
}

it("reads people, side by side", async () => {
  const runs = runCount(3);
  const deployed = unstable_readConfig({ config: "wrangler.jsonc" }).vars.MODEL as string;
  const models = specs();
  if (!models.length) models.push(`${BINDING}${deployed}`);

  const proxy = models.some((m) => m.startsWith(BINDING)) ? await getPlatformProxy<{ AI: Ai }>({ configPath: "eval/wrangler.jsonc", persist: false }) : null;
  const raw: string[] = [];
  try {
    const drafters = models.map((m) => (m.startsWith(BINDING) ? new WorkersAIDrafter(recording(proxy!.env.AI, raw), m.slice(BINDING.length)) : drafterFor(m)));
    const rows = [await score(new HeuristicDrafter())];
    for (const d of drafters) {
      console.log(`Scoring ${d.name}, ${runs} run${runs === 1 ? "" : "s"}…`);
      rows.push(await score(d, { runs }));
    }
    console.log(`\n${new Date().toISOString().slice(0, 10)}\n\n${report(rows)}\n`);
    if (env.EVAL_RAW && raw.length) console.log(`Raw replies, in order:\n${raw.join("\n")}\n`);
    expect(rows.filter((r) => r.incomplete).map((r) => r.incomplete)).toEqual([]);
  } finally {
    await proxy?.dispose();
  }
});
