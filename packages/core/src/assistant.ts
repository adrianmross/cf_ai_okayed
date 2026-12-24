import { convertToModelMessages, stepCountIs, streamText, type LanguageModel, type ModelMessage, type UIMessage } from "ai";
import { DEMO_AGENT, DEMO_SYSTEM, demoSystem, demoTools, type DemoBackend } from "./demo.ts";
import type { OkayedService } from "./service.ts";

/**
 * One turn of the demo assistant, on any runtime: the platform brings the model, the saved messages and a way to reach
 * the person's okayed, and gets back a stream of the reply.
 */

const SMALL_TALK = /^\s*(?:hi|hey|hello|yo|hiya|howdy|thanks|thank you|ty|good (?:morning|afternoon|evening)|what can you do|who are you|how were you built)\b[\s!.?,]*(?:there|again)?[\s!.?]*$/i;

function lastUserText(messages: ModelMessage[]): string {
  const m = [...messages].reverse().find((x) => x.role === "user");
  if (!m) return "";
  return typeof m.content === "string" ? m.content : m.content.map((p) => (p.type === "text" ? p.text : "")).join(" ");
}

export interface AssistantTurn {
  model: LanguageModel;
  messages: UIMessage[];
  backend: DemoBackend;
  /** What the assistant says it is when asked; Cloudflare's by default. */
  builtWith?: string;
  onFinish?: unknown;
  abortSignal?: AbortSignal;
}

export async function assistantTurn(o: AssistantTurn) {
  const { tools, toolApproval } = demoTools(o.backend);
  return streamText({
    model: o.model,
    system: o.builtWith ? demoSystem(o.builtWith) : DEMO_SYSTEM,
    messages: await convertToModelMessages(o.messages),
    tools,
    toolApproval,
    stopWhen: stepCountIs(5),
    // Llama calls the same tool again after its result instead of answering, so after a result it can only reply.
    // A greeting once set off a merge, so small talk gets no tools at all.
    prepareStep: ({ messages }) => (messages.at(-1)?.role === "tool" || SMALL_TALK.test(lastUserText(messages)) ? { activeTools: [] } : {}),
    ...(o.onFinish ? { onFinish: o.onFinish as never } : {}),
    ...(o.abortSignal ? { abortSignal: o.abortSignal } : {}),
  });
}

/** The demo's tools talking straight to a service in the same process. */
export function serviceBackend(svc: OkayedService): DemoBackend {
  return {
    request: async (input) => {
      const out = await svc.submitRequest(DEMO_AGENT, input);
      return { status: out.status, ...(out.reason ? { reason: out.reason } : {}), ...(out.cardId ? { cardId: out.cardId } : {}) };
    },
    byRef: (ref) => svc.requestByRef(DEMO_AGENT, ref),
    // The demo's checks are always green.
    use: async (event, act, res) => {
      const r = await svc.verify({ event, aud: DEMO_AGENT, act, res, consume: true, facts: { "checks.pass": true } });
      return r.ok ? { ok: true, left: r.left, ...(r.receipt ? { receipt: r.receipt } : {}) } : { ok: false, reason: r.reason };
    },
    proposePolicy: async (sentence) => {
      const card = await svc.chat(sentence);
      return { cardId: card.id, kind: card.kind, sentence: card.sentence };
    },
  };
}
