import ts from "typescript";

/**
 * A module shows a command as an item through `commandItem` or `commandChoiceAction`
 * (`apps/web/src/modules/command-items.ts`; docs/progress/m6-change-amplification.md B3): the icon
 * and whether it can run come from the command in one place. The rule fails, in a module's
 * production code, on reading the command state itself (`commandState`) and on an object literal
 * with both `icon` and `disabled` (an item built by hand).
 */

/** The helpers, and the shell side that implements the host's `commandState`. */
export const COMMAND_ITEM_FILES = [
  "apps/web/src/modules/command-items.ts",
  "apps/web/src/modules/use-modules.ts",
];

function isModuleProduction(file: string): boolean {
  return (
    file.startsWith("apps/web/src/modules/") &&
    !/\.test\.tsx?$/.test(file) &&
    !COMMAND_ITEM_FILES.includes(file)
  );
}

function propertyNames(node: ts.ObjectLiteralExpression): Set<string> {
  const names = new Set<string>();
  for (const property of node.properties) {
    const name = property.name;
    if (name !== undefined && (ts.isIdentifier(name) || ts.isStringLiteral(name))) names.add(name.text);
  }
  return names;
}

/** `file:line: ...` for each hand-built command item or command state read in a module. */
export function commandItemViolations(file: string, source: string): string[] {
  if (!isModuleProduction(file)) return [];
  const kind = file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, kind);
  const violations: string[] = [];
  const report = (node: ts.Node, message: string) => {
    const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
    violations.push(`${file}:${line}: ${message}`);
  };
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node) && node.text === "commandState" && !ts.isPropertySignature(node.parent)) {
      report(node, "reads the command state itself; use commandItem or commandChoiceAction");
    }
    if (ts.isObjectLiteralExpression(node)) {
      const names = propertyNames(node);
      if (names.has("icon") && names.has("disabled")) {
        report(node, "builds a command item by hand; use commandItem or commandChoiceAction");
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return violations;
}
