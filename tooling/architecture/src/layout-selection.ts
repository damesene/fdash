import ts from "typescript";

/**
 * One place decides the layout (AGENTS.md "Layout and input", docs/architecture.md "Layouts"):
 * the app shell picks a screen composition from `LAYOUTS`, and every composition is a complete
 * screen of its own. No other component branches on the layout, or on the input type, to render
 * differently; density and input look come from tokens (`fine:`/`coarse:` variants). Pure checks
 * over file contents, so the tests can prove each one fails on a violation.
 */

/** A file allowed to do what a rule forbids, and why. */
export type AllowList = Readonly<Record<string, string>>;

/** Files that may know which layout is shown. Layout compositions are not listed: they need not. */
export const LAYOUT_ALLOW_LIST: AllowList = {
  "apps/web/src/ui/app-shell.tsx":
    "the selection point: shows the composition `LAYOUTS` maps the layout to, and hands the layout to the command context and to back handling (web-core decides what it changes)",
  "apps/web/src/ui/layouts/layouts.ts": "the map from layout to composition",
  "apps/web/src/features/layout/use-layout.ts":
    "runs the layout policy (`decideLayout`) and holds its result",
  "apps/web/src/features/shell/use-shell-context.ts":
    "puts the layout into the command context; web-core commands decide what it changes (tab walking, transfer targets)",
  "apps/web/src/ui/settings-dialog.tsx":
    "edits the device's layout override setting (auto, single, dual), not the layout shown",
};

/** Files that may read the input type in JavaScript. */
export const INPUT_ALLOW_LIST: AllowList = {
  "packages/ui-kit/src/ui-root.tsx":
    "defines the input context (`data-input` for the tokens, `useInputDensity`)",
  "packages/ui-kit/src/modal.tsx":
    "a bottom sheet on touch, a dialog with a mouse: different elements, not styles",
  "packages/ui-kit/src/menu.tsx":
    "a bottom sheet on touch, a dropdown or dialog with a mouse: different elements",
  "packages/ui-kit/src/file-list.tsx":
    "the virtualised list needs its row height as a number (`listMetrics`)",
  "packages/ui-kit/src/density.ts": "the row heights of each input as numbers, checked against the tokens",
  "apps/web/src/features/layout/use-layout.ts":
    "runs the input policy (`decideInput`) from the primary pointer",
  "apps/web/src/infrastructure/browser-platform.ts": "implements `Platform.coarsePointer` with a media query",
  "apps/web/src/ui/settings-dialog.tsx": "edits the device's input override setting, not the input in use",
};

const LAYOUT_NAMES = new Set(["single", "dual"]);
const INPUT_NAMES = new Set(["fine", "coarse"]);
/** Identifiers that read, decide or select the layout. */
const LAYOUT_IDENTIFIERS = new Set(["layout", "useLayout", "LAYOUTS", "decideLayout"]);
/** Identifiers that read or decide the input type. */
const INPUT_IDENTIFIERS = new Set(["useInputDensity", "coarsePointer", "decideInput", "matchMedia"]);
const EQUALITY = new Set([
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken,
]);

function visit(node: ts.Node, callback: (node: ts.Node) => void): void {
  callback(node);
  node.forEachChild((child) => visit(child, callback));
}

function stringValue(node: ts.Node): string | undefined {
  return ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) ? node.text : undefined;
}

/** Where `source` names one of `identifiers` or compares a value with one of `names`. */
function readsOf(
  fileName: string,
  source: string,
  identifiers: ReadonlySet<string>,
  names: ReadonlySet<string>,
): string[] {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const at = (node: ts.Node, what: string) => {
    const { line } = file.getLineAndCharacterOfPosition(node.getStart(file));
    found.push(`${fileName}:${line + 1}: ${what}`);
  };
  const isName = (node: ts.Node) => {
    const value = stringValue(node);
    return value !== undefined && names.has(value);
  };
  visit(file, (node) => {
    if ((ts.isIdentifier(node) || ts.isPrivateIdentifier(node)) && identifiers.has(node.text)) {
      at(node, `reads "${node.text}"`);
    } else if (ts.isBinaryExpression(node) && EQUALITY.has(node.operatorToken.kind)) {
      const literal = [node.left, node.right].find(isName);
      if (literal !== undefined) at(node, `compares with "${stringValue(literal)}"`);
    } else if (ts.isCaseClause(node) && isName(node.expression)) {
      at(node, `switches on "${stringValue(node.expression)}"`);
    }
  });
  return found;
}

/** Places where a file outside `allowList` reads the layout shown or compares with a layout name. */
export function layoutReadViolations(
  fileName: string,
  source: string,
  allowList = LAYOUT_ALLOW_LIST,
): string[] {
  return fileName in allowList ? [] : readsOf(fileName, source, LAYOUT_IDENTIFIERS, LAYOUT_NAMES);
}

/** Places where a file outside `allowList` reads the input type or compares with an input name. */
export function inputReadViolations(
  fileName: string,
  source: string,
  allowList = INPUT_ALLOW_LIST,
): string[] {
  return fileName in allowList ? [] : readsOf(fileName, source, INPUT_IDENTIFIERS, INPUT_NAMES);
}

/** The folder of the layout compositions, one subfolder per layout. */
const LAYOUTS_DIR = "apps/web/src/ui/layouts";
/** The selection point: the only file that imports the compositions. */
const LAYOUTS_MAP = `${LAYOUTS_DIR}/layouts.ts`;

/**
 * Imports of a layout's own folder (`layouts/<name>/`) from outside it: only the selection point
 * may import a composition, and one layout never borrows another's parts (shared parts live next
 * to `layouts.ts` or outside `layouts/`).
 */
export function compositionImportViolations(fileName: string, source: string): string[] {
  if (fileName === LAYOUTS_MAP) return [];
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const from = fileName.split("/");
  const found: string[] = [];
  for (const statement of file.statements) {
    if (!(ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement))) continue;
    const specifier = statement.moduleSpecifier;
    if (specifier === undefined || !ts.isStringLiteral(specifier) || !specifier.text.startsWith("."))
      continue;
    const target = resolve(from.slice(0, -1), specifier.text);
    const layout = layoutFolder(target);
    if (layout !== undefined && layout !== layoutFolder(fileName)) {
      const { line } = file.getLineAndCharacterOfPosition(statement.getStart(file));
      found.push(`${fileName}:${line + 1}: imports ${target} from outside its layout`);
    }
  }
  return found;
}

/** The layout folder (`layouts/<name>`) a repository path is in, if any. */
function layoutFolder(path: string): string | undefined {
  if (!path.startsWith(`${LAYOUTS_DIR}/`)) return undefined;
  const rest = path.slice(LAYOUTS_DIR.length + 1).split("/");
  return rest.length > 1 ? rest[0] : undefined;
}

/** A relative import resolved against the importing file's folder (POSIX segments). */
function resolve(dir: readonly string[], specifier: string): string {
  const parts = [...dir];
  for (const segment of specifier.split("/")) {
    if (segment === "..") parts.pop();
    else if (segment !== ".") parts.push(segment);
  }
  return parts.join("/");
}
