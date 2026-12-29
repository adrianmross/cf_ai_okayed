import { Scanner, type Seen, type View } from "@/lib/okayed/weave";

// What SealScanner reads with: a Scanner in a worker where the browser has module workers, and on the page itself
// where it hasn't. Either way the page hands over the part of the camera's picture the scanner asked for, and gets
// back what was seen and which part to hand over next.

/** Milliseconds a look may take before the picture is left for the next one. */
export const WITHIN = 350;

export interface Looked {
  seen: Seen;
  /** The part of the camera's picture to show it next. */
  next: View;
}

/**
 * What the page sends the worker: a picture and where in the camera's it's from, word to forget what it has, or word
 * that the camera now shows somewhere else.
 */
export type Asked = { id: number; data: ArrayBuffer; width: number; height: number; view: View; frame: { width: number; height: number } } | { reset: true } | { moved: true };

export interface SealReader {
  /** Reads `picture`, which shows `view` of a camera picture as large as `frame`. */
  look(picture: ImageData, view: View, frame: { width: number; height: number }): Promise<Looked>;
  /** Forgets what it has, to read another seal. */
  reset(): void;
  /** The camera's zoom changed: the seal is looked for afresh, and what was read of it is kept. */
  moved(): void;
  close(): void;
}

function onThePage(): SealReader {
  const scanner = new Scanner({ within: WITHIN });
  return {
    look: async (picture, view, frame) => ({ seen: scanner.see(picture, view), next: scanner.view(frame.width, frame.height) }),
    reset: () => scanner.reset(),
    moved: () => scanner.moved(),
    close() {},
  };
}

export function sealReader(): SealReader {
  let worker: Worker;
  try {
    worker = new Worker(new URL("./seal-reader.worker.ts", import.meta.url), { type: "module" });
  } catch {
    return onThePage();
  }
  // If the worker can't start (an old browser, a bundler that leaves it out), the page reads from then on.
  let page: SealReader | undefined;
  let id = 0;
  const waiting = new Map<number, { done: (looked: Looked) => void; failed: (why: Error) => void }>();
  worker.onmessage = (e: MessageEvent<Looked & { id: number }>) => {
    waiting.get(e.data.id)?.done(e.data);
    waiting.delete(e.data.id);
  };
  worker.onerror = () => {
    page ??= onThePage();
    worker.terminate();
    for (const w of waiting.values()) w.failed(new Error("the reader stopped"));
    waiting.clear();
  };
  return {
    look(picture, view, frame) {
      if (page) return page.look(picture, view, frame);
      return new Promise((done, failed) => {
        waiting.set(++id, { done, failed });
        // The picture's bytes are handed over, not copied.
        worker.postMessage({ id, data: picture.data.buffer, width: picture.width, height: picture.height, view, frame } satisfies Asked, [picture.data.buffer]);
      });
    },
    reset() {
      if (page) page.reset();
      else worker.postMessage({ reset: true } satisfies Asked);
    },
    moved() {
      if (page) page.moved();
      else worker.postMessage({ moved: true } satisfies Asked);
    },
    close() {
      worker.terminate();
      waiting.clear();
    },
  };
}
