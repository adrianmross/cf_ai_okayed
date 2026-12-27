import { trace, type Point, type Pose, type TraceOptions } from "@okayed/design/figure";

/** One line the figure's pen drew. */
export interface Stroke {
  alpha: number;
  width: number;
  /** Its points, in runs: a cross has two, every other line one. */
  runs: Point[][];
}

/** The figure's lines as data, instead of as a drawing. */
export function strokesOf(pose: Pose, options: TraceOptions): Stroke[] {
  const out: Stroke[] = [];
  trace(pose, { whole: true, ...options }, {
    begin: (alpha, width) => out.push({ alpha, width, runs: [] }),
    to(x, y, lift) {
      const runs = out.at(-1)!.runs;
      if (lift) runs.push([]);
      runs.at(-1)!.push([x, y]);
    },
    end() {},
  });
  return out;
}

const n = (v: number, places = 1) => String(Number(v.toFixed(places)));

/** Straight from point to point. A closed line's last point is its first, so it's left out for a Z. */
export function polyline(points: Point[], closed = false, places = 1): string {
  const all = closed ? points.slice(0, -1) : points;
  return `M${all.map(([x, y]) => `${n(x, places)} ${n(y, places)}`).join("L")}${closed ? "Z" : ""}`;
}

/** The handles that make a closed run of points a smooth curve: each point's way in and way out, relative to it. */
export function handles(points: Point[]): { v: Point[]; i: Point[]; o: Point[] } {
  const v = points.slice(0, -1);
  const o = v.map((_, k): Point => {
    const a = v[(k + v.length - 1) % v.length]!;
    const b = v[(k + 1) % v.length]!;
    return [(b[0] - a[0]) / 6, (b[1] - a[1]) / 6];
  });
  return { v, o, i: o.map(([x, y]): Point => [-x, -y]) };
}

/** A closed run of points as a smooth curve. */
export function curve(points: Point[], places = 1): string {
  const { v, i, o } = handles(points);
  let d = `M${n(v[0]![0], places)} ${n(v[0]![1], places)}C`;
  for (let k = 0; k < v.length; k++) {
    const to = (k + 1) % v.length;
    const c = [v[k]![0] + o[k]![0], v[k]![1] + o[k]![1], v[to]![0] + i[to]![0], v[to]![1] + i[to]![1], v[to]![0], v[to]![1]];
    d += `${k ? " " : ""}${c.map((x) => n(x, places)).join(" ")}`;
  }
  return `${d}Z`;
}
