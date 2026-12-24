import { DatabaseSync } from "node:sqlite";
import type { Store, Timer, Timers } from "@okayed/core";
import type { Database } from "./database.ts";
import { KeyedQueue, Watchers } from "./queue.ts";

type Tx = Omit<Store, "transaction">;

/**
 * okayed's Store on SQLite (node:sqlite): one table, one row per key, each person's keys apart. A person's
 * transactions run one at a time; each buffers its writes and commits them in one synchronous SQLite transaction,
 * so nothing interleaves with it and "once means once" holds as it does in a Durable Object.
 */
export class SqliteStore implements Store {
  private readonly db: DatabaseSync;
  private readonly user: string;
  private readonly queue: KeyedQueue;
  private readonly changed: (user: string) => void;

  constructor(db: DatabaseSync, user: string, queue = new KeyedQueue(), changed: (user: string) => void = () => undefined) {
    this.db = db;
    this.user = user;
    this.queue = queue;
    this.changed = changed;
    db.exec("CREATE TABLE IF NOT EXISTS kv (user TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (user, key)) WITHOUT ROWID");
  }

  private read(key: string): string | undefined {
    return (this.db.prepare("SELECT value FROM kv WHERE user = ? AND key = ?").get(this.user, key) as { value: string } | undefined)?.value;
  }

  private write(key: string, value: string | null): void {
    if (value === null) this.db.prepare("DELETE FROM kv WHERE user = ? AND key = ?").run(this.user, key);
    else this.db.prepare("INSERT INTO kv (user, key, value) VALUES (?, ?, ?) ON CONFLICT (user, key) DO UPDATE SET value = excluded.value").run(this.user, key, value);
  }

  private scan(prefix: string): [string, string][] {
    const rows = this.db.prepare("SELECT key, value FROM kv WHERE user = ? AND key >= ? AND key < ? ORDER BY key").all(this.user, prefix, `${prefix}￿`) as { key: string; value: string }[];
    return rows.map((r) => [r.key, r.value]);
  }

  async get<T>(key: string): Promise<T | undefined> {
    const v = this.read(key);
    return v === undefined ? undefined : (JSON.parse(v) as T);
  }
  async put<T>(key: string, value: T): Promise<void> {
    this.write(key, JSON.stringify(value));
    this.changed(this.user);
  }
  async delete(key: string): Promise<void> {
    this.write(key, null);
    this.changed(this.user);
  }
  async list<T>(prefix: string): Promise<Map<string, T>> {
    return new Map(this.scan(prefix).map(([k, v]) => [k, JSON.parse(v) as T]));
  }

  transaction<R>(fn: (tx: Tx) => Promise<R>): Promise<R> {
    const run = async () => {
      // Writes wait here until the end; reads see them first.
      const pending = new Map<string, string | null>();
      const tx: Tx = {
        get: async <T>(key: string) => {
          const v = pending.has(key) ? pending.get(key) : this.read(key);
          return v == null ? undefined : (JSON.parse(v) as T);
        },
        put: async <T>(key: string, value: T) => void pending.set(key, JSON.stringify(value)),
        delete: async (key: string) => void pending.set(key, null),
        list: async <T>(prefix: string) => {
          const merged = new Map(this.scan(prefix));
          for (const [k, v] of pending) if (k.startsWith(prefix)) (v === null ? merged.delete(k) : merged.set(k, v));
          return new Map([...merged].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, JSON.parse(v) as T]));
        },
      };
      const out = await fn(tx);
      if (!pending.size) return out;
      this.db.exec("BEGIN IMMEDIATE");
      try {
        for (const [k, v] of pending) this.write(k, v);
        this.db.exec("COMMIT");
      } catch (e) {
        this.db.exec("ROLLBACK");
        throw e;
      }
      this.changed(this.user);
      return out;
    };
    return this.queue.run(this.user, run);
  }
}

/**
 * okayed in one SQLite file, for one process. The file is locked while okayed runs: a second process on it would have
 * its own queues, and two uses of a one-time permission could both go through, so it fails to start instead.
 */
export class SqliteDatabase implements Database {
  readonly kind = "sqlite";
  private readonly db: DatabaseSync;
  private readonly queue = new KeyedQueue();
  private readonly watchers = new Watchers();

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    try {
      this.db.exec("PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE; COMMIT");
    } catch (e) {
      this.db.close();
      if (/locked/i.test((e as Error).message)) throw new Error(`${path} is in use by another okayed. SQLite is for one process; for several, use Postgres (DATABASE_URL).`);
      throw e;
    }
    this.db.exec("CREATE TABLE IF NOT EXISTS timers (user TEXT NOT NULL, id TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (user, id)) WITHOUT ROWID; CREATE INDEX IF NOT EXISTS timers_at ON timers (at)");
  }

  store(user: string): Store {
    return new SqliteStore(this.db, user, this.queue, (u) => this.watchers.tell(u));
  }

  readonly timers: Timers = {
    set: async (t) => void this.db.prepare("INSERT INTO timers (user, id, at) VALUES (?, ?, ?) ON CONFLICT (user, id) DO UPDATE SET at = excluded.at").run(t.user, t.id, t.at),
    clear: async (user, id) => void this.db.prepare("DELETE FROM timers WHERE user = ? AND id = ?").run(user, id),
    due: async (now, limit) => this.db.prepare("SELECT user, id, at FROM timers WHERE at <= ? ORDER BY at LIMIT ?").all(now, limit).map((r) => ({ ...r }) as unknown as Timer),
  };

  watch(user: string, changed: () => void): () => void {
    return this.watchers.add(user, changed);
  }

  async close(): Promise<void> {
    this.db.close();
  }
}
