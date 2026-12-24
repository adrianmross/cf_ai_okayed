import type { AddressInfo } from "node:net";
import { okayedServer, type NodeOptions } from "../src/server.ts";

export const PG = process.env.TEST_DATABASE_URL;

export async function boot(o: Partial<NodeOptions> = {}) {
  const server = okayedServer({ secret: "44".repeat(32), limits: { signups: 1000, agent: 1000, chat: 1000 }, ...o });
  await new Promise<void>((r) => server.listen(0, r));
  const base = `http://localhost:${(server.address() as AddressInfo).port}`;
  const call = async (method: string, path: string, token?: string, body?: unknown) => {
    const r = await fetch(`${base}${path}`, { method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, body: (await r.json()) as Record<string, any> };
  };
  const stop = () =>
    new Promise<void>((r) => {
      server.close(() => setTimeout(r, 20));
      server.closeAllConnections();
    });
  return { base, call, stop };
}

export type Booted = Awaited<ReturnType<typeof boot>>;

/** A person whose rules ask about everything, and an agent of theirs. */
export async function people(s: Booted) {
  const { body: me } = await s.call("POST", "/api/users");
  const u = `/api/u/${me.userId}`;
  await s.call("PUT", `${u}/policy`, me.ownerToken, { rules: [] });
  const { body: agent } = await s.call("POST", `${u}/agents`, me.ownerToken, { name: "ci" });
  return { u, userId: me.userId as string, owner: me.ownerToken as string, agent: agent as { id: string; token: string } };
}

export const READ = { act: "github.read", res: ["github:acme/web"], why: "notes" };
