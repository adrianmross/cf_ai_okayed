import { useChat } from "@ai-sdk/react";
import { useAgentChat } from "@cloudflare/ai-chat/react";
import { useAgent } from "agents/react";
import { DefaultChatTransport, lastAssistantMessageIsCompleteWithApprovalResponses, type UIMessage } from "ai";
import { useCallback, useMemo, useRef } from "react";
import { call, type Session } from "./session";

/** The demo chat, however the server carries it. */
export interface Chat {
  messages: UIMessage[];
  status: "submitted" | "streaming" | "ready" | "error";
  send: (text: string) => void;
  stop: () => void;
  clear: () => void;
  respond: (r: { id: string; approved: boolean; reason?: string }) => unknown;
}

/** On Cloudflare: the person's chat agent, over the Agents SDK's socket. */
export function useCloudflareChat(session: Session): Chat {
  const url = new URL(session.api);
  const agent = useAgent({
    agent: "okayed-chat",
    name: session.userId,
    host: url.host,
    protocol: url.protocol === "https:" ? "wss" : "ws",
    query: { token: session.ownerToken },
  } as never);
  const chat = useAgentChat({ agent: agent as never });
  return {
    messages: chat.messages,
    status: chat.status,
    send: (text) => void chat.sendMessage({ text }),
    stop: () => void chat.stop(),
    clear: () => chat.clearHistory(),
    respond: chat.addToolApprovalResponse,
  };
}

export const savedMessages = async (s: Session) => (await call<{ messages: UIMessage[] }>(s, "GET", "/assistant")).messages;

/** Everywhere else: the AI SDK's own chat over HTTP. */
export function useHttpChat(session: Session, saved: UIMessage[], onError: (e: Error) => void): Chat {
  const transport = useMemo(
    () =>
      new DefaultChatTransport<UIMessage>({
        api: `${session.api}/api/u/${session.userId}/assistant`,
        headers: session.ownerToken ? { authorization: `Bearer ${session.ownerToken}` } : {},
      }),
    [session],
  );
  const chat = useChat({ id: session.userId, messages: saved, transport, onError, sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithApprovalResponses });
  const { setMessages, stop } = chat;
  const clearing = useRef(false);
  const clear = useCallback(async () => {
    if (clearing.current) return;
    clearing.current = true;
    try {
      await stop();
      await call(session, "DELETE", "/assistant");
      setMessages([]);
    } catch (e) {
      onError(e as Error);
    } finally {
      clearing.current = false;
    }
  }, [session, stop, setMessages, onError]);
  return {
    messages: chat.messages,
    status: chat.status,
    send: (text) => void chat.sendMessage({ text }),
    stop: () => void stop(),
    clear: () => void clear(),
    respond: chat.addToolApprovalResponse,
  };
}
