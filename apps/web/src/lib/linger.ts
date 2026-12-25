import { useEffect, useRef, useState } from "react";

/** The ids that are on, and each that was, for `ms` after it went: long enough to see what it turned into. */
export function useLinger(on: string[], ms = 2000): string[] {
  const [gone, setGone] = useState<string[]>([]);
  const before = useRef<string[]>([]);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  const key = on.join(" ");
  // Compared while rendering, so one that just went never drops out for a frame.
  const left = before.current.filter((id) => !on.includes(id));
  useEffect(() => {
    const went = before.current.filter((id) => !on.includes(id));
    before.current = on;
    if (!went.length) return;
    setGone((g) => [...g, ...went]);
    const t = setTimeout(() => {
      timers.current.delete(t);
      setGone((g) => g.filter((id) => !went.includes(id)));
    }, ms);
    timers.current.add(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` is `on`, by value
  }, [key, ms]);
  useEffect(() => {
    const all = timers.current;
    return () => all.forEach(clearTimeout);
  }, []);
  return [...new Set([...on, ...left, ...gone])];
}
