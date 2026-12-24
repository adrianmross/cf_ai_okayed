import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { FallbackDrafter, HeuristicDrafter, OpenAICompatibleDrafter, scriptedModel, withDecisions, type DecisionEnv, type Drafter } from "@okayed/core";
import { simulateStreamingMiddleware, wrapLanguageModel, type LanguageModel } from "ai";

/** Which model this server uses, if any. Everything that picks one is here. */
export interface ModelOptions {
  /** Any OpenAI-compatible endpoint, up to /v1. */
  baseUrl: string;
  model: string;
  apiKey?: string;
}

/**
 * What turns people's words into proposals: the model, with the model-free heuristic behind it, or just that. A decision
 * model reads what kind of message it is first, when DECISION_* sets one.
 */
export function drafterFor(o: ModelOptions | undefined, env: DecisionEnv): Drafter {
  const heuristic = new HeuristicDrafter();
  return withDecisions(o ? new FallbackDrafter(new OpenAICompatibleDrafter(o), heuristic) : heuristic, env);
}

/** What plays the demo's assistant: the model, or a scripted stand-in. */
export function assistantFor(o?: ModelOptions): { model: () => LanguageModel; builtWith: string } {
  if (!o) return { model: scriptedModel, builtWith: "a scripted stand-in for a model, on okayed's own server" };
  const provider = createOpenAICompatible({ name: "okayed", baseURL: o.baseUrl.replace(/\/$/, ""), ...(o.apiKey ? { apiKey: o.apiKey } : {}) });
  // Many compatible servers stream tool calls badly or not at all, and the replies are one line anyway.
  const model = wrapLanguageModel({ model: provider(o.model), middleware: simulateStreamingMiddleware() });
  return { model: () => model, builtWith: `${o.model}, on okayed's own server` };
}
