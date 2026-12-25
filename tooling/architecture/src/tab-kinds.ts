import ts from "typescript";
import { isClientSource, namesTab } from "./tab-folder.ts";

/**
 * Only the registry of tab kinds and a kind's own folder know kinds (ADR-0038 section 5): a tab's
 * `kind` is compared nowhere else, so a new kind is a folder and a registry entry, not a branch in the
 * shell. The rule fails on `kind` of a value that names a tab (`namesTab`) as a side of a comparison,
 * in a `switch`, as a key (`TITLES[tab.kind]`) or taken out of a tab by destructuring. Passing it on
 * (storing a tab) is fine.
 */

const COMPARISONS: ReadonlySet<ts.SyntaxKind> = new Set([
  ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
]);

/** The folder of kinds, per package: `tab-kinds/`. */
const KINDS = /^(?:packages\/web-core|apps\/web)\/src\/tab-kinds\//;

function isTabKind(node: ts.Expression): boolean {
  return ts.isPropertyAccessExpression(node) && node.name.text === "kind" && namesTab(node.expression);
}

function branchesOnKind(node: ts.Node): boolean {
  if (ts.isBinaryExpression(node) && COMPARISONS.has(node.operatorToken.kind)) {
    return isTabKind(node.left) || isTabKind(node.right);
  }
  if (ts.isSwitchStatement(node)) return isTabKind(node.expression);
  if (ts.isElementAccessExpression(node)) return isTabKind(node.argumentExpression);
  if (ts.isVariableDeclaration(node) && ts.isObjectBindingPattern(node.name)) {
    return (
      node.initializer !== undefined &&
      namesTab(node.initializer) &&
      node.name.elements.some((element) => (element.propertyName ?? element.name).getText() === "kind")
    );
  }
  return false;
}

/** `file:line: ...` for each place outside `tab-kinds/` that branches on a tab's kind. */
export function tabKindViolations(file: string, source: string): string[] {
  if (!isClientSource(file) || KINDS.test(file)) return [];
  const kind = file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, kind);
  const violations: string[] = [];
  const visit = (node: ts.Node): void => {
    if (branchesOnKind(node)) {
      const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
      violations.push(`${file}:${line}: branches on a tab's kind; ask the kind (kindOf(tab), ADR-0038)`);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return violations;
}
