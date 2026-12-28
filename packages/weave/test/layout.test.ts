import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { bearing, CUTS, HUB, layoutOf, PROFILES, radiusAt, signsOf, weaveLie, weavePaths } from "../src/layout.ts";
import { numbers } from "./numbers.ts";

const TAU = Math.PI * 2;
const some = (layout: ReturnType<typeof layoutOf>, seed: number) => {
  const next = numbers(seed);
  return signsOf(layout, Uint8Array.from({ length: layout.bits }, () => (next() < 0.5 ? 1 : 0)));
};

describe.each(PROFILES.flatMap((profile) => CUTS.map((cut) => ({ profile, cut, name: `${profile.name} ${cut.name}` }))))("a $name weave", ({ profile, cut }) => {
  const layout = layoutOf(profile, cut);

  it("keeps its lines between the middle and the edge, whatever they carry", () => {
    for (const seed of [1, 2, 3]) {
      const signs = some(layout, seed);
      for (const [j, line] of layout.lines.entries()) {
        for (let k = 0; k < 720; k++) {
          const r = radiusAt(layout, line, (k / 720) * TAU, signs[j]!);
          expect(r).toBeGreaterThan(HUB + 0.035);
          expect(r).toBeLessThan(0.94);
        }
      }
    }
  });

  it("is a different drawing for every bit", () => {
    const next = numbers(9);
    const bits = Uint8Array.from({ length: layout.bits }, () => (next() < 0.5 ? 1 : 0));
    const one = JSON.stringify(weavePaths(layout, signsOf(layout, bits), 100, 4));
    for (const i of [0, 7, layout.bits >> 1, layout.bits - 1]) {
      const other = bits.slice();
      other[i]! ^= 1;
      expect(JSON.stringify(weavePaths(layout, signsOf(layout, other), 100, 4))).not.toBe(one);
    }
    expect(() => signsOf(layout, bits.slice(1))).toThrow(/holds/);
  });

  it("is where the figure's lines settle: the same curves, by the figure's own count of lines and angles", () => {
    const signs = some(layout, 4);
    const lie = weaveLie(layout, signs);
    const per = profile.lines;
    for (const [j, line] of layout.lines.entries()) {
      for (const t of [0, 1, 2.5, 4]) {
        // The figure counts from the right, the seal from the top.
        expect(lie(line.weave, line.index / (per - 1), t - Math.PI / 2)).toBeCloseTo(radiusAt(layout, line, t, signs[j]!), 10);
      }
    }
  });
});

describe("rings", () => {
  it.each(PROFILES)("never touch in a $name weave: neighbours lean at different places", (profile) => {
    const layout = layoutOf(profile, CUTS[0]!);
    for (const seed of [1, 2, 3, 4]) {
      const signs = some(layout, seed);
      let least = Infinity;
      for (let j = 0; j + 1 < layout.lines.length; j++) {
        for (let k = 0; k < 1440; k++) {
          const t = (k / 1440) * TAU;
          least = Math.min(least, radiusAt(layout, layout.lines[j + 1]!, t, signs[j + 1]!) - radiusAt(layout, layout.lines[j]!, t, signs[j]!));
        }
      }
      expect(least).toBeGreaterThan(layout.gap * 0.5);
    }
  });
});

describe("the bearing line", () => {
  it.each(PROFILES)("is unlike itself turned, mirrored or both, for $cells cells", ({ cells }) => {
    const b = bearing(cells);
    for (let shift = 0; shift < cells; shift++) {
      let same = 0;
      let mirror = 0;
      for (let k = 0; k < cells; k++) {
        same += b[k]! * b[(k + shift) % cells]!;
        mirror += b[k]! * b[(shift - k + cells) % cells]!;
      }
      if (shift) expect(Math.abs(same)).toBeLessThanOrEqual(cells / 3);
      expect(Math.abs(mirror)).toBeLessThanOrEqual(cells / 3);
    }
  });
});

// The figure's lines settle into a weave on React Native's UI thread too, where a function only sees what's above it.
describe("layout.ts runs on React Native's UI thread", () => {
  const file = ts.createSourceFile("layout.ts", readFileSync(join(import.meta.dirname, "../src/layout.ts"), "utf8"), ts.ScriptTarget.Latest, true);

  it("marks every function, the ones inside others too", () => {
    const unmarked: string[] = [];
    const visit = (n: ts.Node): void => {
      if ((ts.isFunctionDeclaration(n) || ts.isArrowFunction(n) || ts.isFunctionExpression(n)) && n.body) {
        const first = ts.isBlock(n.body) ? n.body.statements[0] : undefined;
        if (!(first && ts.isExpressionStatement(first) && ts.isStringLiteral(first.expression) && first.expression.text === "worklet")) unmarked.push(n.getText().slice(0, 40));
      }
      ts.forEachChild(n, visit);
    };
    visit(file);
    expect(unmarked).toEqual([]);
  });

  it("brings nothing in, and uses only what is defined above", () => {
    expect(file.statements.filter(ts.isImportDeclaration)).toEqual([]);
    const order = new Map<string, number>();
    file.statements.forEach((s, i) => {
      if (ts.isFunctionDeclaration(s)) order.set(s.name!.text, i);
      if (ts.isVariableStatement(s)) for (const d of s.declarationList.declarations) order.set(d.name.getText(), i);
    });
    const wrong: string[] = [];
    file.statements.forEach((s, i) => {
      const visit = (n: ts.Node): void => {
        if (ts.isTypeNode(n)) return;
        const named = n.parent && ((ts.isPropertyAccessExpression(n.parent) && n.parent.name === n) || (ts.isPropertyAssignment(n.parent) && n.parent.name === n));
        if (ts.isIdentifier(n) && !named && (order.get(n.text) ?? -1) > i) wrong.push(n.text);
        ts.forEachChild(n, visit);
      };
      if (ts.isFunctionDeclaration(s) || ts.isVariableStatement(s)) visit(s);
    });
    expect(wrong).toEqual([]);
  });
});
