import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

// React Native runs these files' functions on its UI thread. Its compiler hands each function a copy of the top-level
// names it uses, taken when the function is made, so a name defined further down would be undefined there. Types can't
// catch that, and nothing in a browser would show it.
describe.each(["swipe-model.ts", "figure-model.ts", "seal-model.ts"])("%s runs on React Native's UI thread", (name) => {
  const file = ts.createSourceFile(name, readFileSync(join(import.meta.dirname, "../src/okayed", name), "utf8"), ts.ScriptTarget.Latest, true);

  it("marks every function", () => {
    const unmarked: string[] = [];
    const check = (name: string, body: ts.Node | undefined) => {
      const first = body && ts.isBlock(body) ? body.statements[0] : undefined;
      if (!(first && ts.isExpressionStatement(first) && ts.isStringLiteral(first.expression) && first.expression.text === "worklet")) unmarked.push(name);
    };
    for (const s of file.statements) {
      if (ts.isFunctionDeclaration(s)) check(s.name!.text, s.body);
      if (ts.isVariableStatement(s)) for (const d of s.declarationList.declarations) if (d.initializer && ts.isArrowFunction(d.initializer)) check(d.name.getText(), d.initializer.body);
    }
    expect(unmarked).toEqual([]);
  });

  it("keeps the file's own names out of parameters' defaults, where they'd be undefined", () => {
    const names = new Set(file.statements.flatMap((s) => (ts.isFunctionDeclaration(s) ? [s.name!.text] : ts.isVariableStatement(s) ? s.declarationList.declarations.map((d) => d.name.getText()) : [])));
    const wrong: string[] = [];
    const visit = (n: ts.Node): void => {
      if (ts.isIdentifier(n) && names.has(n.text)) wrong.push(n.text);
      ts.forEachChild(n, visit);
    };
    for (const s of file.statements) if (ts.isFunctionDeclaration(s)) for (const p of s.parameters) if (p.initializer) visit(p.initializer);
    expect(wrong).toEqual([]);
  });

  it("brings nothing in but types", () => {
    const values = file.statements.filter(ts.isImportDeclaration).filter((s) => !s.importClause?.isTypeOnly).map((s) => s.getText());
    expect(values).toEqual([]);
  });

  it("uses only what is defined above, and nothing of a page", () => {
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
        if (ts.isIdentifier(n) && !named && ((order.get(n.text) ?? -1) > i || /^(window|document|navigator|performance|matchMedia|devicePixelRatio)$/.test(n.text))) wrong.push(n.text);
        ts.forEachChild(n, visit);
      };
      if (ts.isFunctionDeclaration(s) || ts.isVariableStatement(s)) visit(s);
    });
    expect(wrong).toEqual([]);
  });
});
