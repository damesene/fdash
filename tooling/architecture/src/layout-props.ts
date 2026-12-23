import ts from "typescript";

/**
 * `LayoutProps` (`apps/web/src/ui/layouts/layout-props.ts`) is what every layout composition gets,
 * the same for each (m6-change-amplification B5). A part only one layout has (the single layout's
 * places drawer, its pager) reaches it through a generic slot (`surface`: which of a layout's own
 * views is shown), never as a field of its own. The rule fails on a property of the file's types
 * named after such a part.
 */
export const LAYOUT_PROPS_FILE = "apps/web/src/ui/layouts/layout-props.ts";

/** Names of parts one layout has; `placesSections` (what modules add to the places view) is generic. */
const LAYOUT_PART = /drawer|pager|^places$/i;

/** `file:line: ...` for each property named after one layout's part. */
export function layoutPropsViolations(source: string): string[] {
  const sourceFile = ts.createSourceFile(LAYOUT_PROPS_FILE, source, ts.ScriptTarget.Latest, true);
  const violations: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isPropertySignature(node) && ts.isIdentifier(node.name) && LAYOUT_PART.test(node.name.text)) {
      const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
      violations.push(
        `${LAYOUT_PROPS_FILE}:${line}: "${node.name.text}" is one layout's part; use the generic surface slot`,
      );
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return violations;
}
