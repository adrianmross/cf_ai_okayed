import type { Store, Timers } from "@okayed/core";
import { PostgresDatabase } from "./postgres.ts";
import { SqliteDatabase } from "./sqlite.ts";

/** What okayed keeps everything in. A person's data is reached only through their own store. */
export interface Database {
  readonly kind: "sqlite" | "postgres";
  store(user: string): Store;
  readonly timers: Timers;
  /** Calls `changed` after anything of this person's changes, whichever process changed it. Returns how to stop. */
  watch(user: string, changed: () => void): () => void;
  close(): Promise<void>;
}

/** `postgres://…` (several processes may share it), a SQLite file (one process), or ":memory:". */
export function openDatabase(url: string): Database {
  return /^postgres(?:ql)?:\/\//.test(url) ? new PostgresDatabase(url) : new SqliteDatabase(url);
}
