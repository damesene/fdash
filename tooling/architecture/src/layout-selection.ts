import ts from "typescript";

/**
 * One place decides the layout (AGENTS.md "Layout and input", docs/architecture/layouts.md):
 * the app shell picks a screen composition from `LAYOUTS`, and every composition is a complete
 * screen of its own. No other component branches on the layout, or on the input type, to render
 * differently; density and input look come from tokens (`fine:`/`coarse:` variants). The input is
 * decided once (web-core `decideInput`, typed `InputMode`); what depends on it is decided in one
 * web-core function (`renameUi`, `needsTouchLayout`) or one ui-kit primitive (`Modal`, `Menu`,
 * `FileList`). Pure checks over file contents, so the tests can prove each one fails on a violation.
 */

/** A file allowed to do what a rule forbids, and why. */
export type AllowList = Readonly<Record<string, string>>;

/** Files that may know which layout is shown. Layout compositions are not listed: they need not. */
export const LAYOUT_ALLOW_LIST: AllowList = {
  "apps/web/src/ui/app-shell.tsx":
    "the selection point: shows the composition `LAYOUTS` maps the layout to, and hands the layout to web-core, which says which tabs are on screen",
  "apps/web/src/features/shell/use-shell.ts":
    "runs the layout policy (`useLayout`) and hands the layout to the command context and to back handling (web-core decides what it changes)",
  "apps/web/src/ui/layouts/layouts.ts": "the map from layout to composition",
  "apps/web/src/ui/detached-shell.tsx":
    "the root of a window with one tab: runs the policy for the input, theme and measured element; it has one composition and reads no layout",
  "apps/web/src/features/layout/use-layout.ts":
    "runs the layout policy (`decideLayout`) and holds its result",
  "apps/web/src/features/shell/use-shell-context.ts":
    "puts the layout into the command context; web-core commands decide what it changes (tab walking, transfer targets)",
};

/**
 * Files that may read the input type in JavaScript, compare with an input name or spell one out
 * (`"fine" | "coarse"` instead of `InputMode`).
 */
export const INPUT_ALLOW_LIST: AllowList = {
  "packages/web-core/src/layout/layout-policy.ts":
    "decides the input (`decideInput`, `InputMode`, `DEFAULT_INPUT`) and what follows from it alone (`needsTouchLayout`)",
  "packages/web-core/src/commands/inline-rename.ts":
    "decides where a rename is edited on each input (`renameUi`): inline or in the dialog",
  "packages/web-core/src/screens/table-selection.ts":
    "decides what a click selects in a table (`rowClick`): a finger ticks boxes, so a tap must not drop them",
  "packages/web-core/src/ports/platform.ts": "declares `Platform.coarsePointer`, the policy's input",
  "packages/ui-kit/src/ui-root.tsx":
    "defines the input context (`data-input` for the tokens, `useInputDensity`)",
  "packages/ui-kit/src/modal.tsx":
    "a bottom sheet on touch, a dialog with a mouse: different elements, not styles",
  "packages/ui-kit/src/settings-frame.tsx":
    "the focus starts in the search with a mouse and on the heading with a finger, whose keyboard would cover the page",
  "packages/ui-kit/src/menu.tsx":
    "a bottom sheet on touch, a dropdown or dialog with a mouse: different elements",
  "packages/ui-kit/src/file-list.tsx":
    "the virtualised list needs its row height as a number (`listMetrics`)",
  "packages/ui-kit/src/record-table.tsx":
    "the virtualised table needs its row height as a number (`listMetrics`); a tap opens what a double-click does",
  "packages/ui-kit/src/use-is-dark.ts": "asks for the dark theme, not for the input",
  "packages/ui-kit/src/use-most-drawn.ts": "asks how many pixels of the device make one, not for the input",
  "packages/ui-kit/src/density.ts": "the row heights of each input as numbers, checked against the tokens",
  "apps/web/src/features/layout/use-layout.ts":
    "runs the input policy (`decideInput`) from the primary pointer",
  "apps/web/src/infrastructure/browser-platform.ts": "implements `Platform.coarsePointer` with a media query",
};

const LAYOUT_NAMES = new Set(["single", "dual"]);
const INPUT_NAMES = new Set(["fine", "coarse"]);
/** Identifiers that read, decide or select the layout. */
const LAYOUT_IDENTIFIERS = new Set(["layout", "useLayout", "LAYOUTS", "decideLayout"]);
/** Identifiers that read or decide the input type. */
const INPUT_IDENTIFIERS = new Set(["useInputDensity", "coarsePointer", "decideInput", "matchMedia"]);

/**
 * apps/web files that may use the ui-kit `Dialog` or `Sheet` directly instead of `Modal`, which
 * picks one by the input (owner decision 2026-12-23). None so far; an entry needs its reason.
 */
export const DIALOG_ALLOW_LIST: AllowList = {};
/** The ui-kit containers `Modal` chooses between. */
const MODAL_CONTAINERS = new Set(["Dialog", "Sheet"]);
const UI_KIT = "@fdash-app/ui-kit";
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
  /** Also report a name spelled out anywhere else (a type `"fine" | "coarse"`, a default value). */
  literals = false,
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
  const compared = (node: ts.Node) =>
    ts.isCaseClause(node.parent) ||
    (ts.isBinaryExpression(node.parent) && EQUALITY.has(node.parent.operatorToken.kind));
  visit(file, (node) => {
    if ((ts.isIdentifier(node) || ts.isPrivateIdentifier(node)) && identifiers.has(node.text)) {
      // A re-export (`export { decideInput } from`) passes the name on without reading it.
      if (!ts.isExportSpecifier(node.parent)) at(node, `reads "${node.text}"`);
    } else if (literals && isName(node) && !compared(node)) {
      at(node, `names "${stringValue(node)}"`);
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
  return fileName in allowList ? [] : readsOf(fileName, source, INPUT_IDENTIFIERS, INPUT_NAMES, true);
}

/**
 * Imports of the ui-kit `Dialog` or `Sheet` in an apps/web file outside `allowList`: apps show a
 * modal view with `Modal`, which is a sheet on touch and a dialog with a mouse.
 */
export function directDialogViolations(
  fileName: string,
  source: string,
  allowList = DIALOG_ALLOW_LIST,
): string[] {
  if (fileName in allowList) return [];
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  for (const statement of file.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    if (statement.moduleSpecifier.text !== UI_KIT) continue;
    const bindings = statement.importClause?.namedBindings;
    if (bindings === undefined || !ts.isNamedImports(bindings)) continue;
    for (const element of bindings.elements) {
      const imported = (element.propertyName ?? element.name).text;
      if (!MODAL_CONTAINERS.has(imported)) continue;
      const { line } = file.getLineAndCharacterOfPosition(element.getStart(file));
      found.push(`${fileName}:${line + 1}: imports ${imported} from ${UI_KIT}; use Modal`);
    }
  }
  return found;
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
