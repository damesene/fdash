import ts from "typescript";

/**
 * Plugin pages are drawn at one place (ADR-0038): an iframe that is moved in the document loads
 * again and loses its state, so only ui-kit's `PluginFrame` makes an `<iframe>` and only the frame
 * layer (`apps/web/src/features/frames/`) draws it. A view asks for a place with `FrameSlot`.
 */

/** The one file with an `<iframe>`. */
export const FRAME_PRIMITIVE = "packages/ui-kit/src/plugin-frame.tsx";
const LAYER = "apps/web/src/features/frames/";
/** Files that may name `PluginFrame`: the primitive, ui-kit's public list and the layer. */
const NAMES_IT = [FRAME_PRIMITIVE, "packages/ui-kit/src/index.ts"];

function isIframe(node: ts.Node): boolean {
  if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node))
    return node.tagName.getText() === "iframe";
  if (!ts.isCallExpression(node)) return false;
  const [name] = node.arguments;
  return (
    /(?:^|\.)createElement$/.test(node.expression.getText()) &&
    name !== undefined &&
    ts.isStringLiteralLike(name) &&
    name.text.toLowerCase() === "iframe"
  );
}

/** `file:line: ...` for each frame made or drawn elsewhere in production code of the web client. */
export function pluginFrameViolations(file: string, source: string): string[] {
  if (/\.test\.tsx?$/.test(file)) return [];
  const mayName = NAMES_IT.includes(file) || file.startsWith(LAYER);
  const kind = file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, kind);
  const violations: string[] = [];
  const visit = (node: ts.Node): void => {
    const found =
      file !== FRAME_PRIMITIVE && isIframe(node)
        ? "makes an iframe; only PluginFrame does"
        : !mayName && ts.isIdentifier(node) && node.text === "PluginFrame"
          ? "draws a plugin's frame; use FrameSlot, the frame layer draws it"
          : undefined;
    if (found !== undefined) {
      const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
      violations.push(`${file}:${line}: ${found} (ADR-0038)`);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return violations;
}
