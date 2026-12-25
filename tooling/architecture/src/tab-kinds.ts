import ts from "typescript";

/**
 * Only `tab-kinds/` knows kinds (ADR-0038 section 5): what kind a tab is (`kindId`) and what its kind
 * keeps in it (`kindData`) are read nowhere else, so a new kind is a folder and a registry entry, not
 * a branch in the shell. Other code asks (web-core `tab-kinds/tab-questions.ts`, or a kind's own entry
 * such as `folderData`). The two names belong to tabs alone, so every read is found by name, whatever
 * the tab is called: `props.tab.kindId`, `({ kindData }) => ...`, `tab["kindId"]`.
 *
 * That code outside does not import the registry or a kind's insides, and that one kind does not
 * import another, are dependency-cruiser rules (`tab-kinds-entry-only`, `tab-kinds-isolated`).
 */

const SCANNED = ["packages/web-core/src/", "apps/web/src/"];
const FIELDS: ReadonlySet<string> = new Set(["kindId", "kindData"]);

/** The folder of kinds, per package: `tab-kinds/`. */
const KINDS = /^(?:packages\/web-core|apps\/web)\/src\/tab-kinds\//;

/** Production code of the web client; tests may inspect a tab's insides. */
function isClientSource(file: string): boolean {
  return (
    SCANNED.some((root) => file.startsWith(root)) &&
    !/\.test\.tsx?$/.test(file) &&
    !/\/(?:test-support|testing)\//.test(file)
  );
}

function readsKind(node: ts.Node): boolean {
  if (ts.isPropertyAccessExpression(node)) return FIELDS.has(node.name.text);
  if (ts.isElementAccessExpression(node)) {
    return ts.isStringLiteralLike(node.argumentExpression) && FIELDS.has(node.argumentExpression.text);
  }
  return ts.isBindingElement(node) && FIELDS.has((node.propertyName ?? node.name).getText());
}

/** `file:line: ...` for each place outside `tab-kinds/` that reads a tab's kind or its data. */
export function tabKindViolations(file: string, source: string): string[] {
  if (!isClientSource(file) || KINDS.test(file)) return [];
  const kind = file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, kind);
  const violations: string[] = [];
  const visit = (node: ts.Node): void => {
    if (readsKind(node)) {
      const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
      violations.push(
        `${file}:${line}: reads what a tab's kind owns; ask the tab (tab-questions.ts, ADR-0038)`,
      );
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return violations;
}
