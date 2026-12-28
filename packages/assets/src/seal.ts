import { actionMeta, type Tone } from "@okayed/design/actions";
import { pathOf, SEAL_MIDDLE, sealChain, sealEdge, sealRing, sealShape, sealWeave, type SealOf, type SealStatus } from "@okayed/design/seal";
import type { Point } from "@okayed/design/figure";
import { createElement } from "react";
import encodeQR from "qr";
import { renderToStaticMarkup } from "react-dom/server";

// A permission's seal without a page: the one receipts show (`PermissionSeal`), as SVG for a picture, a sticker or a film.

/** The light theme's tile colours in okayed.css, from and to, as an image needs them. */
export const SEAL_TONES: Record<Tone, [string, string]> = {
  read: ["#7288a8", "#4c6186"],
  comment: ["#00a6df", "#0072c6"],
  merge: ["#8264e7", "#484ad7"],
  deploy: ["#00b19b", "#007d84"],
  spend: ["#f3743f", "#d32d48"],
  policy: ["#5379df", "#3350c1"],
  any: ["#7a818d", "#575e69"],
};

export interface SealArt extends SealOf {
  used?: number;
  /** null for a rule, which doesn't run out. */
  uses?: number | null;
  status?: SealStatus;
  lines?: number;
  /** One colour for all its lines and nothing filled, for a pen or a foil. */
  ink?: string;
}

const icons = new Map<string, string>();
function icon(act: string): string {
  if (!icons.has(act)) icons.set(act, renderToStaticMarkup(createElement(actionMeta(act).icon, { size: 1 })).replace(/^<svg[^>]*>|<\/svg>$/g, ""));
  return icons.get(act)!;
}
const CROSS = '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>';

/** An arc of a circle round (0, 0), from and to a share of the way round from the top. */
function arc(r: number, from: number, to: number): string {
  const at = (u: number) => `${(r * Math.sin(u * Math.PI * 2)).toFixed(2)} ${(-r * Math.cos(u * Math.PI * 2)).toFixed(2)}`;
  const middle = (from + to) / 2;
  return to <= from ? "" : `M${at(from)}A${r} ${r} 0 0 1 ${at(middle)}A${r} ${r} 0 0 1 ${at(Math.min(to, from + 0.9999))}`;
}

/** A seal round (0, 0), 100 out, as the inside of an SVG. */
export function sealArt({ used = 0, uses = 1, status = "active", lines = 6, ink, ...of }: SealArt): string {
  const shape = sealShape(of);
  const [from, to] = SEAL_TONES[actionMeta(of.act).tone];
  const good = status === "active" && !ink;
  const colour = ink ?? (status === "used" ? from : "#7b8291");
  const edge = pathOf(sealEdge(shape));
  const weave = sealWeave(shape, 100, lines).map((l: Point[]) => pathOf(l)).join("");
  const r = 100 * SEAL_MIDDLE;
  const id = `s-${from.slice(1)}`;
  let ring = "";
  if (good || ink) {
    const { left, pieces } = sealRing({ used, uses });
    const gap = pieces > 1 ? 0.22 : 0;
    const cut = Array.from({ length: pieces }, (_, i) => {
      const at = (i + gap / 2) / pieces;
      const all = (1 - gap) / pieces;
      return [arc(r - 3, at, at + all), arc(r - 3, at, at + all * (pieces > 1 ? Number(i >= used) : left))];
    });
    ring = uses === null
      ? `<path d="${sealChain(r - 3).map((l: Point[]) => pathOf(l)).join("")}" stroke="${ink ?? "#fff"}" stroke-width="${ink ? 1.4 : 3.4}"/>`
      : `<g stroke="${ink ?? "#fff"}" stroke-width="${ink ? 2 : 6.5}"><path d="${cut.map((c) => c[0]).join("")}" opacity=".28"/><path d="${cut.map((c) => c[1]).join("")}"/></g>`;
  }
  const body = good
    ? `<defs><linearGradient id="${id}" x1="0" y1="0" x2=".6" y2="1"><stop stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs><path d="${edge}" fill="url(#${id})"/><path d="${weave}" stroke="#fff" stroke-width=".9" opacity=".5"/><circle r="${r + 4}" fill="${to}"/>`
    : `<path d="${edge}" stroke="${colour}" stroke-width="${ink ? 1.2 : 3}"/><path d="${weave}" stroke="${colour}" stroke-width=".9" opacity="${ink ? 0.9 : 0.55}"/>`;
  return `<g fill="none" stroke-linejoin="round" stroke-linecap="butt">${body}${ring}<g transform="translate(-27 -27) scale(2.25)" stroke="${good ? "#fff" : colour}" stroke-width="2.2" stroke-linecap="round">${status === "revoked" ? CROSS : icon(of.act)}</g></g>`;
}

/** A file of its own. */
export const sealSvg = (seal: SealArt, title: string): string => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-102 -102 204 204" width="204" height="204" role="img"><title>${title}</title>${sealArt(seal)}</svg>\n`;

/** Some permissions, as a page of them would be, for art and for tests. */
export function somePermissions(count: number): SealArt[] {
  const kinds: ((i: number) => SealArt)[] = [
    (i) => ({ act: "github.pr.merge", res: [`repo:adrianmross/okayed`, `pr:${i + 100}`], risk: "medium" }),
    (i) => ({ act: "github.pr.comment", res: [`pr:${i + 40}`], uses: i % 2 ? null : 5, used: i % 4 }),
    (i) => ({ act: "github.read", res: [`repo:example/${i}`], uses: null }),
    (i) => ({ act: "site.deploy", res: [`site:example.com/${i}`], risk: "high" }),
    (i) => ({ act: "spend.money", res: [`usd:${i * 5 + 20}`], risk: i % 2 ? "high" : "medium" }),
    (i) => ({ act: "github.pr.comment", res: [`pr:${i + 400}`], uses: 3, used: 1 }),
  ];
  return Array.from({ length: count }, (_, i) => kinds[(i * 5 + Math.floor(i / 6)) % kinds.length]!(i));
}

/** A QR code as one path, in units of its own dots, and how many of them it's across. */
export function codePath(text: string): { d: string; size: number } {
  // The least error correction: it's read off a clean screen, and fewer dots means larger ones.
  const dots = encodeQR(text, "raw", { ecc: "low", border: 1 }).slice(1, -1).map((row) => row.slice(1, -1));
  let d = "";
  dots.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      if (!row[x]) continue;
      const from = x;
      while (row[x + 1]) x++;
      d += `M${from} ${y}h${x + 1 - from}v1H${from}z`;
    }
  });
  return { d, size: dots.length };
}

/**
 * A seal that a camera reads: its petals or thorns round a code that holds the whole signed permission (`packGrant` in
 * @okayed/grant). The code is dark on white in either theme, or some cameras won't read it.
 */
export function sealCodeArt(seal: SealArt, text: string): string {
  const { d, size } = codePath(text);
  // Four empty dots all round, as the code's own standard asks.
  const side = 138;
  const dot = side / (size + 8);
  const [from, to] = SEAL_TONES[actionMeta(seal.act).tone];
  const shape = sealShape(seal);
  return `<g fill="none"><path d="${pathOf(sealEdge(shape))}" fill="${from}"/><path d="${sealWeave(shape, 100, 9).map((l: Point[]) => pathOf(l)).join("")}" stroke="#fff" stroke-width=".7" opacity=".55"/><rect x="${-side / 2}" y="${-side / 2}" width="${side}" height="${side}" rx="9" fill="#fff" stroke="${to}" stroke-width="1.6"/><path transform="translate(${-side / 2 + dot * 4} ${-side / 2 + dot * 4}) scale(${dot})" d="${d}" fill="#0b1020" shape-rendering="crispEdges"/></g>`;
}
