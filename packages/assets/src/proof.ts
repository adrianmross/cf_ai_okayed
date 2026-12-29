import { actionMeta } from "@okayed/design/actions";
import { proofAt, proofInk, proofLines, proofModel, type ProofOf } from "@okayed/design/proof";
import { pathOf, type SealStatus } from "@okayed/design/seal";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SEAL_TONES } from "./seal.ts";

// A proof seal without a page: the one `ProofSeal` draws, as SVG for a picture, a print or a film. Its lines are a
// code a camera reads (packages/weave), so what's drawn here is as exact as what's on a screen.

export interface ProofArt extends ProofOf {
  status?: SealStatus;
  /** One colour for all of it and nothing filled, for a pen, a foil or a page of its own colour. */
  ink?: string;
  /** Its own two colours, from and to, in place of its action's. */
  tones?: [string, string];
  /** For a seal that moves: how many seconds in. */
  at?: number;
  /** How heavy its lines are, 1 as they are. A camera reads from about 0.7 to 1.6. */
  weight?: number;
  /** Dashes, on and off, with the seal 100 out. */
  dash?: [number, number];
}

const icons = new Map<string, string>();
function icon(act: string): string {
  if (!icons.has(act)) icons.set(act, renderToStaticMarkup(createElement(actionMeta(act).icon, { size: 1 })).replace(/^<svg[^>]*>|<\/svg>$/g, ""));
  return icons.get(act)!;
}
const CROSS = '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>';

/** A proof seal round (0, 0), 100 out, as the inside of an SVG. */
export function proofArt({ status = "active", ink, tones, at = 0, weight = 1, dash, ...of }: ProofArt): string {
  const model = proofModel(of);
  const [from, to] = tones ?? SEAL_TONES[actionMeta(of.act).tone];
  const good = status === "active" && !ink;
  const colour = ink ?? (status === "used" ? from : "#7b8291");
  const stroke = good ? "#fff" : colour;
  const width = (proofInk(model) * weight).toFixed(2);
  const edge = pathOf(model.edge.map(([x, y]) => [x * 100, y * 100]));
  const lines = proofLines(model, proofAt(model, at)).map((l) => pathOf(l, true, 2)).join("");
  const r = (100 * model.hub).toFixed(2);
  const id = `p-${from.slice(1)}`;
  const body = good
    ? `<defs><linearGradient id="${id}" x1="0" y1="0" x2=".6" y2="1"><stop stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs><path d="${edge}" fill="url(#${id})"/>`
    : `<path d="${edge}" stroke="${colour}" stroke-width="${ink ? 1.2 : 1.5}"/>`;
  // The icon is 24 across as drawn, and sits inside the middle's ring.
  const scale = (model.hub * 100 * 1.24) / 24;
  return `<g fill="none" stroke-linejoin="round" stroke-linecap="butt">${body}<path d="${lines}" stroke="${stroke}" stroke-width="${width}"${dash ? ` stroke-dasharray="${dash.join(" ")}"` : ""}/><circle r="${r}" ${good ? `fill="${to}" ` : ""}stroke="${stroke}" stroke-width="${width}"/><g transform="translate(${(-12 * scale).toFixed(2)} ${(-12 * scale).toFixed(2)}) scale(${scale.toFixed(3)})" stroke="${stroke}" stroke-width="2.2" stroke-linecap="round">${status === "revoked" ? CROSS : icon(of.act)}</g></g>`;
}

/** A file of its own. */
export const proofSvg = (seal: ProofArt, title: string): string => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-102 -102 204 204" width="408" height="408" role="img"><title>${title}</title>${proofArt(seal)}</svg>\n`;
