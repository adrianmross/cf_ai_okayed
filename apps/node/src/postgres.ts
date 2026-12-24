import type { Store, Timer, Timers } from "@okayed/core";
import pg from "pg";
import type { Database } from "./database.ts";
import { KeyedQueue, Watchers } from "./queue.ts";

type Tx = Omit<Store, "transaction">;
type Queryable = Pick<pg.ClientBase, "query">;

const CHANNEL = "okayed_changed";

// Keys sort by code point ("C"), as they do in the other stores.
const SCHEMA = `
CREATE TABLE IF NOT EXISTS okayed_kv (
  person TEXT COLLATE "C" NOT NULL,
  key TEXT COLLATE "C" NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (person, key)
);
CREATE TABLE IF NOT EXISTS okayed_timers (
  person TEXT COLLATE "C" NOT NULL,
  id TEXT COLLATE "C" NOT NULL,
  at BIGINT NOT NULL,
  PRIMARY KEY (person, id)
);
CREATE INDEX IF NOT EXISTS okayed_timers_at ON okayed_timers (at);`;

/**
 * okayed on Postgres, for more than one process. Every write to a person's data holds that person's advisory lock for
 * its whole transaction, so there is one writer per person across all processes, as in a Durable Object: "once means
 * once" and limits hold however many servers there are. Changes are announced with NOTIFY when they commit.
 */
export class PostgresDatabase implements Database {
  readonly kind = "postgres";
  private readonly pool: pg.Pool;
  private readonly url: string;
  private readonly queue = new KeyedQueue();
  private readonly watchers = new Watchers();
  private setup: Promise<void> | undefined;
  private listener: pg.Client | undefined;
  private listening: Promise<void> | undefined;
  private closed = false;

  constructor(url: string) {
    this.url = url;
    this.pool = new pg.Pool({ connectionString: url, max: 10 });
    // An idle connection dropped by the server is replaced on the next query.
    this.pool.on("error", (e) => console.error("postgres:", e.message));
  }

  /** Creates the tables once; tried again on the next call if it fails. */
  private ready(): Promise<void> {
    this.setup ??= this.locked("~schema", async (c) => void (await c.query(SCHEMA))).catch((e) => {
      this.setup = undefined;
      throw e;
    });
    return this.setup;
  }

  private async locked<R>(person: string, fn: (c: Queryable) => Promise<R>): Promise<R> {
    const c = await this.pool.connect();
    let broken: Error | undefined;
    try {
      await c.query("BEGIN");
      await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 4841))", [person]);
      const out = await fn(c);
      await c.query("COMMIT");
      return out;
    } catch (e) {
      await c.query("ROLLBACK").catch((x: Error) => (broken = x));
      throw e;
    } finally {
      c.release(broken);
    }
  }

  store(person: string): Store {
    const over = (q: () => Queryable): Tx => ({
      get: async <T>(key: string) => {
        const r = await q().query<{ value: string }>("SELECT value FROM okayed_kv WHERE person = $1 AND key = $2", [person, key]);
        return r.rows[0] ? (JSON.parse(r.rows[0].value) as T) : undefined;
      },
      put: async <T>(key: string, value: T) => {
        await q().query("INSERT INTO okayed_kv (person, key, value) VALUES ($1, $2, $3) ON CONFLICT (person, key) DO UPDATE SET value = excluded.value", [person, key, JSON.stringify(value)]);
      },
      delete: async (key: string) => {
        await q().query("DELETE FROM okayed_kv WHERE person = $1 AND key = $2", [person, key]);
      },
      list: async <T>(prefix: string) => {
        const r = await q().query<{ key: string; value: string }>("SELECT key, value FROM okayed_kv WHERE person = $1 AND starts_with(key, $2) ORDER BY key", [person, prefix]);
        return new Map(r.rows.map((x) => [x.key, JSON.parse(x.value) as T]));
      },
    });
    // One transaction per person from this process at a time, so a busy person waits here and not on connections.
    const transaction = async <R>(fn: (tx: Tx) => Promise<R>): Promise<R> => {
      await this.ready();
      return this.queue.run(person, () =>
        this.locked(person, async (c) => {
          let wrote = false;
          const raw = over(() => c);
          const out = await fn({
            get: raw.get,
            list: raw.list,
            put: (k, v) => ((wrote = true), raw.put(k, v)),
            delete: (k) => ((wrote = true), raw.delete(k)),
          });
          if (wrote) await c.query("SELECT pg_notify($1, $2)", [CHANNEL, person]);
          return out;
        }),
      );
    };
    const direct = over(() => this.pool);
    return {
      get: async (key) => (await this.ready(), direct.get(key)),
      list: async (prefix) => (await this.ready(), direct.list(prefix)),
      put: (key, value) => transaction((tx) => tx.put(key, value)),
      delete: (key) => transaction((tx) => tx.delete(key)),
      transaction,
    };
  }

  readonly timers: Timers = {
    set: async (t) => {
      await this.ready();
      await this.pool.query("INSERT INTO okayed_timers (person, id, at) VALUES ($1, $2, $3) ON CONFLICT (person, id) DO UPDATE SET at = excluded.at", [t.user, t.id, t.at]);
    },
    clear: async (user, id) => {
      await this.ready();
      await this.pool.query("DELETE FROM okayed_timers WHERE person = $1 AND id = $2", [user, id]);
    },
    due: async (now, limit): Promise<Timer[]> => {
      await this.ready();
      const r = await this.pool.query<{ person: string; id: string; at: string }>("SELECT person, id, at FROM okayed_timers WHERE at <= $1 ORDER BY at LIMIT $2", [now, limit]);
      return r.rows.map((x) => ({ user: x.person, id: x.id, at: Number(x.at) }));
    },
  };

  watch(user: string, changed: () => void): () => void {
    this.listening ??= this.listen();
    return this.watchers.add(user, changed);
  }

  /** One connection hears every process's changes. If it drops, it reconnects and tells everyone to look again. */
  private async listen(): Promise<void> {
    for (let wait = 250; !this.closed; wait = Math.min(wait * 2, 10_000)) {
      const c = new pg.Client({ connectionString: this.url, keepAlive: true });
      try {
        const dropped = new Promise<void>((resolve) => {
          c.on("error", () => resolve());
          c.on("end", () => resolve());
        });
        c.on("notification", (m) => m.payload && this.watchers.tell(m.payload));
        await c.connect();
        await c.query(`LISTEN ${CHANNEL}`);
        this.listener = c;
        wait = 250;
        this.watchers.tellAll();
        await dropped;
      } catch (e) {
        console.error("postgres listen:", (e as Error).message);
      }
      await c.end().catch(() => undefined);
      if (!this.closed) await new Promise((r) => setTimeout(r, wait));
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    await this.listener?.end().catch(() => undefined);
    await this.pool.end();
  }
}
