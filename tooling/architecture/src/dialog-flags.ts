import ts from "typescript";

/**
 * The shell's dialogs are one value (`ShellDialog` in `use-shell-dialog-actions.ts`, at most one
 * open; docs/progress/m6-change-amplification.md B2), not one boolean state per dialog: a new
 * dialog is a new member of that union, and "is any dialog open" stays one comparison. The rule
 * fails on a React state whose name says a thing is open (`const [aboutOpen, setAboutOpen] =
 * useState(...)`) in apps/web production code.
 */

function isAppProduction(file: string): boolean {
  return file.startsWith("apps/web/src/") && !/\.test\.tsx?$/.test(file) && !file.includes("/test-support/");
}

/** `file:line: ...` for each `useState` whose state is named `<something>Open`. */
export function dialogFlagViolations(file: string, source: string): string[] {
  if (!isAppProduction(file)) return [];
  const kind = file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, kind);
  const violations: string[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isArrayBindingPattern(node.name) &&
      node.initializer !== undefined &&
      ts.isCallExpression(node.initializer) &&
      /(?:^|\.)useState$/.test(node.initializer.expression.getText(sourceFile))
    ) {
      const first = node.name.elements[0];
      if (first !== undefined && ts.isBindingElement(first) && ts.isIdentifier(first.name)) {
        const name = first.name.text;
        if (/^[a-z]\w*Open$/.test(name)) {
          const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
          violations.push(
            `${file}:${line}: "${name}" is an open flag of its own; make the dialog a member of ShellDialog (one value)`,
          );
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return violations;
}
