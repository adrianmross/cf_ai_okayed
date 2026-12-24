/** Runs work with the same key one at a time, in order. */
export class KeyedQueue {
  private readonly tails = new Map<string, Promise<unknown>>();

  run<T>(key: string, work: () => Promise<T>): Promise<T> {
    const next = (this.tails.get(key) ?? Promise.resolve()).then(work, work);
    const tail = next.catch(() => undefined).then(() => {
      if (this.tails.get(key) === tail) this.tails.delete(key);
    });
    this.tails.set(key, tail);
    return next;
  }
}

/** Who wants to hear about whom, within this process. */
export class Watchers {
  private readonly all = new Map<string, Set<() => void>>();

  add(user: string, changed: () => void): () => void {
    const set = this.all.get(user) ?? new Set();
    this.all.set(user, set.add(changed));
    return () => {
      set.delete(changed);
      if (!set.size && this.all.get(user) === set) this.all.delete(user);
    };
  }
  tell(user: string): void {
    for (const f of this.all.get(user) ?? []) f();
  }
  tellAll(): void {
    for (const user of [...this.all.keys()]) this.tell(user);
  }
}
