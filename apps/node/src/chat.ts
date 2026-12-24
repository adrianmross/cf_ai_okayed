import { OkayedError, assistantTurn, serviceBackend, type OkayedService, type Store } from "@okayed/core";
import { createUIMessageStream, createUIMessageStreamResponse, type LanguageModel, type UIMessage } from "ai";

/** The saved conversation. A new id means it was cleared, so a reply still on its way isn't saved into it. */
interface Saved {
  id: string;
  messages: UIMessage[];
}

const KEEP = 200;

/**
 * The demo chat over plain HTTP, in the AI SDK's own stream format: GET the messages, POST them with a new one to get
 * the reply, DELETE to clear. Only the person reaches it. The messages they send are theirs to edit; what the
 * assistant may do is decided by okayed's grants, never by what the transcript says.
 */
export function chatRoutes(o: { store: Store; svc: OkayedService; assistant: { model: () => LanguageModel; builtWith: string }; allow: () => boolean; newId: () => string }) {
  const load = async (): Promise<Saved> => (await o.store.get<Saved>("assistant")) ?? { id: "", messages: [] };
  const save = (id: string, messages: UIMessage[]) =>
    o.store.transaction(async (tx) => {
      const now = (await tx.get<Saved>("assistant")) ?? { id: "", messages: [] };
      if (now.id === id) await tx.put<Saved>("assistant", { id, messages: messages.slice(-KEEP) });
    });

  return async (route: string, req: Request, body: Record<string, unknown>): Promise<Response | undefined> => {
    if (route === "GET /assistant") return Response.json({ messages: (await load()).messages });
    if (route === "DELETE /assistant") {
      await o.store.put<Saved>("assistant", { id: o.newId(), messages: [] });
      return Response.json({ ok: true });
    }
    if (route !== "POST /assistant") return undefined;
    const messages = body.messages as UIMessage[];
    if (!Array.isArray(messages) || !messages.length || messages.length > 2 * KEEP || !messages.every((m) => m && typeof m.id === "string" && Array.isArray(m.parts))) throw new OkayedError(400, "send the conversation as messages");
    if (!o.allow()) {
      const id = "chat-limit";
      return createUIMessageStreamResponse({
        stream: createUIMessageStream({
          execute: ({ writer }) => {
            writer.write({ type: "text-start", id });
            writer.write({ type: "text-delta", id, delta: "That's a lot of messages at once. Give me a minute, then ask again." });
            writer.write({ type: "text-end", id });
          },
        }),
      });
    }
    const { id } = await load();
    await save(id, messages);
    const turn = await assistantTurn({ model: o.assistant.model(), builtWith: o.assistant.builtWith, messages, backend: serviceBackend(o.svc), abortSignal: req.signal });
    return turn.toUIMessageStreamResponse({
      originalMessages: messages,
      generateMessageId: o.newId,
      onFinish: ({ messages: all }) => save(id, all),
      onError: (e) => {
        console.error("assistant:", e);
        return "The assistant's model didn't answer.";
      },
    });
  };
}
