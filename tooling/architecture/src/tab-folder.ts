import ts from "typescript";

/**
 * Code reads the folder a tab shows only through `folderOf(tab)` (web-core
 * `workspace/workspace-state.ts`; docs/progress/m6-change-amplification.md B4), the first step of
 * tab kinds (ADR-0038): when a tab becomes `{ id, kind, data }`, only `folderOf` changes. The
 * workspace model itself (`packages/web-core/src/workspace/`) owns the field and is exempt.
 *
 * Syntactic, so by name: the rule fails on `.location` read from a value that names a tab (an
 * identifier containing "tab", `activeTab(...)`, `findTab(...)`, `...tabs[i]`). Tests are exempt:
 * they may inspect the model's state.
 */

const SCANNED = ["packages/web-core/src/", "apps/web/src/"];
const MODEL = "packages/web-core/src/workspace/";

/** Production code of the web client; tests may inspect a tab's insides. */
export function isClientSource(file: string): boolean {
  return (
    SCANNED.some((root) => file.startsWith(root)) &&
    !/\.test\.tsx?$/.test(file) &&
    !/\/(?:test-support|testing)\//.test(file)
  );
}

function unwrap(node: ts.Expression): ts.Expression {
  let current = node;
  while (ts.isNonNullExpression(current) || ts.isParenthesizedExpression(current))
    current = current.expression;
  return current;
}

/** Whether an expression names a tab. */
export function namesTab(node: ts.Expression): boolean {
  const expression = unwrap(node);
  if (ts.isIdentifier(expression)) return /tab/i.test(expression.text);
  if (ts.isCallExpression(expression) && ts.isIdentifier(expression.expression)) {
    return ["activeTab", "findTab"].includes(expression.expression.text);
  }
  if (ts.isElementAccessExpression(expression)) {
    const target = unwrap(expression.expression);
    return ts.isPropertyAccessExpression(target) ? target.name.text === "tabs" : namesTab(target);
  }
  return false;
}

/** `file:line: ...` for each tab's `.location` read outside the workspace model. */
export function tabFolderViolations(file: string, source: string): string[] {
  if (!isClientSource(file) || file.startsWith(MODEL)) return [];
  const kind = file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, kind);
  const violations: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAccessExpression(node) && node.name.text === "location" && namesTab(node.expression)) {
      const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
      violations.push(`${file}:${line}: reads a tab's location; use folderOf(tab) (ADR-0038)`);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return violations;
}
