import { runGrantFlow, type FlowRuntime, type FlowTarget } from "./flow.ts";
import type { Clock, FlowEvent, FlowParams, Lifecycle, Randomness, Store } from "./ports.ts";

/**
 * A grant's lifecycle on any store with transactions: what Cloudflare Workflows does for the Worker, for everywhere
 * else. A flow's finished steps, waits and events are kept in the person's own store. Whenever something happens (it
 * starts, an event arrives, a wait runs out) the flow is replayed from the top: recorded steps return what they
 * returned before, and it stops at the first wait that has no answer yet. So a restart loses nothing, and any process
 * that shares the store can carry a flow on.
 */

/** When each waiting flow should next be looked at, across everyone. One entry per flow; `set` replaces it. */
export interface Timers {
  set(t: Timer): Promise<void>;
  clear(user: string, id: string): Promise<void>;
  /** Entries whose time has come, soonest first. They stay until cleared or replaced. */
  due(now: number, limit: number): Promise<Timer[]>;
}

export interface Timer {
  /** Unix seconds. */
  at: number;
  user: string;
  id: string;
}

export class MemoryTimers implements Timers {
  private readonly all = new Map<string, Timer>();
  async set(t: Timer): Promise<void> {
    this.all.set(`${t.user}/${t.id}`, t);
  }
  async clear(user: string, id: string): Promise<void> {
    this.all.delete(`${user}/${id}`);
  }
  async due(now: number, limit: number): Promise<Timer[]> {
    return [...this.all.values()].filter((t) => t.at <= now).sort((a, b) => a.at - b.at).slice(0, limit);
  }
}

interface FlowRecord {
  params: FlowParams;
  /** Results of finished steps, by name; wrapped, so a step that returned nothing still counts. */
  steps: Record<string, { value?: unknown }>;
  /** When each wait gives up, and what it got: an event, or null when it ran out. */
  waits: Record<string, { until: number; got?: FlowEvent | null }>;
  events: FlowEvent[];
  /** Whoever is carrying the flow on right now. If they die, someone else may after `until`. */
  lease?: { by: string; until: number };
  /** Something happened while it was leased, so the holder should look again before letting go. */
  again?: boolean;
}

const LEASE = 30;
const RETRY = 10;

/** Thrown to stop a replay at a wait that has no answer yet. */
class Waiting extends Error {}

export class DurableLifecycle implements Lifecycle {
  target!: FlowTarget;
  private readonly d: { userId: string; store: Store; timers: Timers; clock: Clock; random: Randomness };

  constructor(d: { userId: string; store: Store; timers: Timers; clock: Clock; random: Randomness }) {
    this.d = d;
  }

  async start(id: string, params: FlowParams): Promise<void> {
    // The timer first: if this process dies half way, the flow is still found and carried on.
    await this.timer(id, this.d.clock.now());
    await this.d.store.transaction(async (tx) => {
      if (await tx.get(`flow:${id}`)) return;
      const early = await tx.get<FlowEvent>(`flow-early:${id}`);
      if (early) await tx.delete(`flow-early:${id}`);
      await tx.put<FlowRecord>(`flow:${id}`, { params, steps: {}, waits: {}, events: early ? [early] : [] });
    });
    await this.advance(id);
  }

  async send(id: string, event: FlowEvent): Promise<void> {
    const kept = await this.d.store.transaction(async (tx) => {
      const flow = await tx.get<FlowRecord>(`flow:${id}`);
      if (flow) await tx.put<FlowRecord>(`flow:${id}`, { ...flow, events: [...flow.events, event] });
      // A decision can beat its flow's start by a moment; anything else for a flow that isn't there came after it ended.
      else if (event.type === "decision") await tx.put(`flow-early:${id}`, event);
      return !!flow;
    });
    if (!kept) return;
    await this.timer(id, this.d.clock.now());
    await this.advance(id);
  }

  /** Carries a flow on as far as it can go now. Safe to call at any time, from any process. */
  async advance(id: string): Promise<void> {
    const by = this.d.random.hex(8);
    const key = `flow:${id}`;
    try {
      for (;;) {
        const got = await this.d.store.transaction(async (tx): Promise<"mine" | "busy" | "gone"> => {
          const flow = await tx.get<FlowRecord>(key);
          if (!flow) return "gone";
          const now = this.d.clock.now();
          if (flow.lease && flow.lease.by !== by && flow.lease.until > now) {
            await tx.put(key, { ...flow, again: true });
            return "busy";
          }
          const { again: _again, ...rest } = flow;
          await tx.put(key, { ...rest, lease: { by, until: now + LEASE } });
          return "mine";
        });
        if (got === "busy") return;
        if (got === "gone") return await this.d.timers.clear(this.d.userId, id);

        const ended = await this.replay(id, by);
        const more = await this.d.store.transaction(async (tx) => {
          const flow = await tx.get<FlowRecord>(key);
          if (flow?.lease?.by !== by) return false;
          if (ended) {
            await tx.delete(key);
            return false;
          }
          const { lease: _lease, ...rest } = flow;
          await tx.put(key, rest);
          return !!flow.again;
        });
        if (ended) return await this.d.timers.clear(this.d.userId, id);
        if (!more) return;
      }
    } catch (e) {
      // What the person decided is stored, so the flow is tried again rather than failing their call.
      console.error(`flow ${id}:`, e);
      await this.release(key, by).catch(() => undefined);
      await this.timer(id, this.d.clock.now() + RETRY).catch(() => undefined);
    }
  }

  /** Runs the flow from the top over its record. True when it reached its end. */
  private async replay(id: string, by: string): Promise<boolean> {
    const key = `flow:${id}`;
    const first = await this.d.store.get<FlowRecord>(key);
    if (!first) return true;
    /** Changes the record, as long as this is still the one carrying it on. */
    const edit = <T>(change: (f: FlowRecord) => T): Promise<T> =>
      this.d.store.transaction(async (tx) => {
        const flow = await tx.get<FlowRecord>(key);
        if (flow?.lease?.by !== by) throw new Waiting();
        const out = change(flow);
        await tx.put(key, flow);
        return out;
      });

    const rt: FlowRuntime = {
      step: async <T>(name: string, fn: () => Promise<T>) => {
        const done = first.steps[name];
        if (done) return done.value as T;
        const value = await fn();
        await edit((f) => void (f.steps[name] = { value }));
        return value;
      },
      waitFor: async (name, type, timeout) => {
        const got = await edit((f) => {
          const now = this.d.clock.now();
          const wait = (f.waits[name] ??= { until: now + Math.max(0, Math.ceil(timeout)) });
          if (wait.got !== undefined) return wait;
          const i = f.events.findIndex((e) => e.type === type);
          if (i >= 0) wait.got = f.events.splice(i, 1)[0]!;
          else if (now >= wait.until) wait.got = null;
          return wait;
        });
        if (got.got !== undefined) return got.got;
        await this.timer(id, got.until);
        throw new Waiting();
      },
    };
    try {
      await runGrantFlow(rt, this.target, first.params);
      return true;
    } catch (e) {
      if (e instanceof Waiting) return false;
      throw e;
    }
  }

  private async release(key: string, by: string): Promise<void> {
    await this.d.store.transaction(async (tx) => {
      const flow = await tx.get<FlowRecord>(key);
      if (flow?.lease?.by !== by) return;
      const { lease: _lease, ...rest } = flow;
      await tx.put(key, rest);
    });
  }

  private timer(id: string, at: number): Promise<void> {
    return this.d.timers.set({ at, user: this.d.userId, id });
  }
}
