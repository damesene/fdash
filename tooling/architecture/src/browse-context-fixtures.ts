import ts from "typescript";

/**
 * Tests build a `BrowseContext` only through `fakeBrowseContext` of web-core's `testing` entry
 * (docs/progress/m6-change-amplification.md A4), so a field added to the context gets its default
 * in one place instead of in every test that builds one.
 *
 * A hand-built context is an object literal with both `pageSize` and `rowsOf` (the pair only the
 * context has; the narrower contexts that pick a few of its fields never hold both). An object
 * literal passed straight to `fakeBrowseContext(...)` is its overrides, not a context, and is
 * allowed.
 */

/** Where the one builder lives. */
export const FAKE_BROWSE_CONTEXT_FILE = "packages/web-core/src/testing/fake-browse-context.ts";

const PAIR = ["pageSize", "rowsOf"] as const;

/** Whether a file is a test or test support: the files this rule covers. */
export function isTestFile(file: string): boolean {
  return /\.test\.tsx?$/.test(file) || /\/(?:test-support|testing)\//.test(file) || file.startsWith("e2e/");
}

function propertyNames(node: ts.ObjectLiteralExpression): Set<string> {
  const names = new Set<string>();
  for (const property of node.properties) {
    const name = property.name;
    if (name !== undefined && (ts.isIdentifier(name) || ts.isStringLiteral(name))) names.add(name.text);
  }
  return names;
}

function isFakeOverrides(node: ts.ObjectLiteralExpression): boolean {
  const parent = node.parent;
  return (
    ts.isCallExpression(parent) &&
    ts.isIdentifier(parent.expression) &&
    parent.expression.text === "fakeBrowseContext" &&
    parent.arguments.includes(node)
  );
}

/** `file:line: ...` for each object literal of a test file that builds a `BrowseContext` by hand. */
export function browseContextFixtureViolations(file: string, source: string): string[] {
  if (file === FAKE_BROWSE_CONTEXT_FILE || !isTestFile(file)) return [];
  const kind = file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, kind);
  const violations: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isObjectLiteralExpression(node) && !isFakeOverrides(node)) {
      const names = propertyNames(node);
      if (PAIR.every((name) => names.has(name))) {
        const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
        violations.push(
          `${file}:${line}: builds a BrowseContext by hand; use fakeBrowseContext from @fdash-app/web-core/testing`,
        );
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return violations;
}
