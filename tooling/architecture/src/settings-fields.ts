import ts from "typescript";

/**
 * The settings are drawn from the web-core table (`USER_SETTING_FIELDS`; docs/progress/m6-change-amplification.md B1),
 * so a new choice is one line of it and its place among the rows, not a state hook, a patch line, a comparison and a
 * select in the window. The files that draw and save settings must not name a field of the table, nor spell out a
 * select's options (only the generic control draws `<option>`s).
 */

/** The files that draw and save the settings that are rows. */
export const SETTINGS_EDITOR_FILES = [
  "apps/web/src/ui/settings/app-setting-rows.tsx",
  "apps/web/src/ui/settings/setting-item.tsx",
  "apps/web/src/ui/settings/scope.ts",
  "apps/web/src/ui/settings/search-results.tsx",
  "apps/web/src/ui/settings/use-app-settings.ts",
] as const;

/** The one control that draws a field's options. */
const OPTIONS_DRAWER = "apps/web/src/ui/settings/setting-item.tsx";

function nameOf(node: ts.Node): string | undefined {
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  if (
    ts.isPropertyAssignment(node) ||
    ts.isShorthandPropertyAssignment(node) ||
    ts.isPropertySignature(node)
  ) {
    return ts.isIdentifier(node.name) || ts.isStringLiteral(node.name) ? node.name.text : undefined;
  }
  if (ts.isBindingElement(node)) {
    const name = node.propertyName ?? node.name;
    return ts.isIdentifier(name) ? name.text : undefined;
  }
  return undefined;
}

/** `file:line: ...` for each settings field named, or select option spelt out, in an editor file. */
export function settingsFieldViolations(
  file: string,
  source: string,
  fieldKeys: readonly string[],
): string[] {
  if (!(SETTINGS_EDITOR_FILES as readonly string[]).includes(file)) return [];
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const keys = new Set(fieldKeys);
  const violations: string[] = [];
  const report = (node: ts.Node, message: string) => {
    const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
    violations.push(`${file}:${line}: ${message}`);
  };
  const visit = (node: ts.Node): void => {
    const name = nameOf(node);
    if (name !== undefined && keys.has(name)) {
      report(node, `names the setting "${name}"; add it to the web-core settings fields instead`);
    }
    const tag =
      ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)
        ? node.tagName.getText(sourceFile)
        : "";
    if (tag === "option" && file !== OPTIONS_DRAWER) {
      report(node, "spells out a select option; settings options are data in the web-core settings fields");
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return violations;
}
