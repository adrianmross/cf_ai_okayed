// The reading half of SealScanner, in a worker, so the page stays smooth while a picture is read.
import { Scanner } from "@/lib/okayed/weave";
import { WITHIN, type Asked } from "@/components/okayed/seal-reader";

const scanner = new Scanner({ within: WITHIN });

self.onmessage = (e: MessageEvent<Asked>) => {
  const asked = e.data;
  if ("reset" in asked) return scanner.reset();
  if ("moved" in asked) return scanner.moved();
  const seen = scanner.see({ data: new Uint8ClampedArray(asked.data), width: asked.width, height: asked.height }, asked.view);
  self.postMessage({ id: asked.id, seen, next: scanner.view(asked.frame.width, asked.frame.height) });
};
