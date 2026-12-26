import ts from "typescript";

/**
 * Styling rules (AGENTS.md "Styling", docs/architecture/styling.md): styles live in the
 * components as Tailwind classes; the only style file is the Tailwind entry of ui-kit, which holds
 * tokens and the page base but no class selectors; inline styles only set CSS custom properties;
 * colours and pixel sizes come from tokens. Pure checks over file names and contents, so the tests
 * can prove each one fails on a violation.
 */

/** The one allowed style file of the app. */
export const THEME_CSS = "packages/ui-kit/src/theme.css";

/**
 * The base styles of plugin pages, which are not the app: plain pages in sandboxed frames without
 * Tailwind, built by plugins (external ones too) with the SDK's files (m6 item 18, A1).
 */
const PLUGIN_PAGE_CSS = "packages/plugin-sdk/page/fdash-page.css";

/** `.css` files other than the theme and the plugin page base (paths relative to the repo). */
export function strayCssFiles(files: readonly string[]): string[] {
  return files.filter((file) => file.endsWith(".css") && file !== THEME_CSS && file !== PLUGIN_PAGE_CSS);
}

/** At-rules the theme may use, with the preludes they may carry when they open a block. */
const STATEMENT_AT_RULES = new Set(["import", "source", "custom-variant"]);
const BLOCK_AT_RULES: Readonly<Record<string, RegExp>> = {
  theme: /^(inline)?$/,
  layer: /^base$/,
  supports: /^\(\s*height:\s*100dvh\s*\)$/,
};
/**
 * Element and attribute selectors the theme may style: the page base, and the input, density and
 * theme switches set by `UiRoot` (alone or combined, e.g. coarse input with comfortable density).
 */
const THEME_SELECTOR = /^(html|body|#root|:root|(\[data-(input|density|theme)(="[a-z]+")?\])+)$/;

/** Violations of the theme rules in the text of `theme.css` (empty when it complies). */
export function themeCssViolations(css: string): string[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const violations: string[] = [];
  let buffer = "";
  for (const char of text) {
    if (char === "{" || char === ";") {
      const prelude = buffer.trim();
      buffer = "";
      if (prelude.startsWith("@")) {
        const [, name = "", rest = ""] = /^@([\w-]+)\s*([\s\S]*)$/.exec(prelude) ?? [];
        const allowed =
          char === "{" ? BLOCK_AT_RULES[name]?.test(rest.trim()) === true : STATEMENT_AT_RULES.has(name);
        if (!allowed) violations.push(`at-rule not allowed: ${prelude}`);
      } else if (char === "{") {
        for (const selector of prelude.split(",").map((part) => part.trim())) {
          if (/\.[A-Za-z_-]/.test(selector)) violations.push(`class selector: ${selector}`);
          else if (!THEME_SELECTOR.test(selector)) violations.push(`selector not allowed: ${selector}`);
        }
      }
    } else if (char === "}") {
      buffer = "";
    } else {
      buffer += char;
    }
  }
  return violations;
}

/** Files allowed to set CSS properties other than custom properties inline, and which ones. */
export interface InlineStyleAllowance {
  readonly properties: readonly string[];
  readonly reason: string;
}

/**
 * Empty: even the virtualised list's geometry goes through custom properties (`--row-top`,
 * `--list-height`). A file that truly needs another inline property is listed here with a reason.
 */
const INLINE_STYLE_ALLOW_LIST: Readonly<Record<string, InlineStyleAllowance>> = {};

function parse(fileName: string, source: string): ts.SourceFile {
  return ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
}

function location(file: ts.SourceFile, node: ts.Node): string {
  const { line } = file.getLineAndCharacterOfPosition(node.getStart(file));
  return `${file.fileName}:${line + 1}`;
}

function propertyName(property: ts.ObjectLiteralElementLike): string | undefined {
  if (ts.isPropertyAssignment(property) || ts.isShorthandPropertyAssignment(property)) {
    const name = property.name;
    if (ts.isIdentifier(name) || ts.isStringLiteral(name)) return name.text;
  }
  return undefined;
}

function visit(node: ts.Node, callback: (node: ts.Node) => void): void {
  callback(node);
  node.forEachChild((child) => visit(child, callback));
}

/**
 * The CSS property a DOM style write sets: `x.style.prop = ...`, `x.style["prop"] = ...` or
 * `x.style.setProperty("prop", ...)`; `null` for anything else, `"?"` when the name is not a
 * literal (a template starting with a literal `--` counts as a custom property).
 */
function styleWrite(node: ts.Node): string | null {
  const isStyle = (expression: ts.Expression) =>
    ts.isPropertyAccessExpression(expression) && expression.name.text === "style";
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
    const target = node.left;
    if (ts.isPropertyAccessExpression(target) && isStyle(target.expression)) return target.name.text;
    if (ts.isElementAccessExpression(target) && isStyle(target.expression)) {
      return ts.isStringLiteral(target.argumentExpression) ? target.argumentExpression.text : "?";
    }
  }
  if (
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    node.expression.name.text === "setProperty" &&
    isStyle(node.expression.expression)
  ) {
    const [name] = node.arguments;
    if (name === undefined) return "?";
    if (ts.isStringLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name)) return name.text;
    // A template whose literal start is `--` names a custom property whatever follows.
    return ts.isTemplateExpression(name) && name.head.text.startsWith("--") ? name.head.text : "?";
  }
  return null;
}

/**
 * `style={...}` attributes, and writes to an element's `style` in code (`element.style.x = ...`,
 * `setProperty`), that set anything but CSS custom properties (`"--x"`), unless the file is on the
 * allow-list for those properties. `fileName` is relative to the repository root.
 */
export function inlineStyleViolations(
  fileName: string,
  source: string,
  allowList: Readonly<Record<string, InlineStyleAllowance>> = INLINE_STYLE_ALLOW_LIST,
): string[] {
  const file = parse(fileName, source);
  const allowed = new Set(allowList[fileName]?.properties ?? []);
  const violations: string[] = [];
  visit(file, (node) => {
    const written = styleWrite(node);
    if (written !== null && !written.startsWith("--") && !allowed.has(written)) {
      violations.push(`${location(file, node)}: inline style "${written}"`);
    }
    if (!ts.isJsxAttribute(node) || node.name.getText(file) !== "style") return;
    const expression =
      node.initializer !== undefined && ts.isJsxExpression(node.initializer)
        ? node.initializer.expression
        : undefined;
    if (expression === undefined || !ts.isObjectLiteralExpression(expression)) {
      violations.push(`${location(file, node)}: style must be an object literal of custom properties`);
      return;
    }
    for (const property of expression.properties) {
      const name = propertyName(property);
      if (name === undefined || (!name.startsWith("--") && !allowed.has(name))) {
        violations.push(`${location(file, property)}: inline style "${name ?? property.getText(file)}"`);
      }
    }
  });
  return violations;
}

/**
 * A Tailwind arbitrary value (`[...]`) holding a size in pixels, rem or em, or a colour literal
 * (audit 2026-12-21: rem and em literals were a loophole; widths and paddings are tokens too).
 */
const ARBITRARY = /\[[^\]\s]*\]/g;
const HARD_CODED = /\d(\.\d+)?(px|r?em)\b|#[0-9a-fA-F]{3,8}\b|\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(/;

/** String literals in a source file whose Tailwind arbitrary values hard-code a colour or a size. */
export function hardCodedStyleViolations(fileName: string, source: string): string[] {
  const file = parse(fileName, source);
  const violations: string[] = [];
  visit(file, (node) => {
    if (
      !ts.isStringLiteral(node) &&
      !ts.isNoSubstitutionTemplateLiteral(node) &&
      !ts.isTemplateHead(node) &&
      !ts.isTemplateMiddle(node) &&
      !ts.isTemplateTail(node)
    ) {
      return;
    }
    for (const match of node.text.matchAll(ARBITRARY)) {
      if (HARD_CODED.test(match[0])) violations.push(`${location(file, node)}: ${match[0]} (use a token)`);
    }
  });
  return violations;
}

/** The file defining the focus ring classes (`FOCUS_RING`, `FOCUS_RING_INSET`). */
export const FOCUS_RING_FILE = "packages/ui-kit/src/focus-ring.ts";

/**
 * ui-kit files that hide the browser's outline on an element without `FOCUS_RING`, with the
 * reason the element needs no ring of its own (docs/progress/m6-accessibility.md item 2).
 */
const OUTLINE_NONE_ALLOW_LIST: Readonly<Record<string, string>> = {
  "packages/ui-kit/src/dialog.tsx":
    "the dialog's content takes focus only on open; its controls draw the ring",
  "packages/ui-kit/src/sheet.tsx": "the sheet's content takes focus only on open; its controls draw the ring",
  "packages/ui-kit/src/settings-frame.tsx":
    "the window of the settings takes focus only on open; its controls draw the ring",
  "packages/ui-kit/src/menu.tsx": "the popup takes focus only on open; its items draw the ring",
  "packages/ui-kit/src/menu-submenu.tsx":
    "the submenu popup takes focus only on open; its items draw the ring",
  "packages/ui-kit/src/busy-overlay.tsx":
    "the restart overlay holds focus while the app cannot be used; it has no controls",
  "packages/ui-kit/src/drawer.tsx": "the drawer takes focus only on open; its controls draw the ring",
  "packages/ui-kit/src/corner-panel.tsx": "the jobs panel takes focus only on open; its rows draw the ring",
  "packages/ui-kit/src/file-list.tsx":
    "the listbox shows focus as the cursor row while it has :focus-visible (item 4)",
  "packages/ui-kit/src/record-table.tsx": "the grid shows focus as its cursor row or cell, as the file list",
  "packages/ui-kit/src/details-pane.tsx":
    "the details take focus only when they cover the list; their controls draw the ring",
  "packages/ui-kit/src/inline-name-editor.tsx":
    "the rename field is focused all the time it is shown; its accent border marks it, also in forced colours",
};

const CLASS_LITERAL = /(?:^|\s)(outline-none|(?:[\w-]+:)*focus-visible:ring-[\w-]+)(?=\s|$)/g;

/**
 * Focus ring violations in a ui-kit source file: `outline-none` without `FOCUS_RING` (outside the
 * allow-listed containers) and a `focus-visible:ring-*` class written outside `focus-ring.ts`, so
 * every control shows the one ring, also in forced colours.
 */
export function focusRingViolations(
  fileName: string,
  source: string,
  allowList: Readonly<Record<string, string>> = OUTLINE_NONE_ALLOW_LIST,
): string[] {
  if (fileName === FOCUS_RING_FILE) return [];
  const file = parse(fileName, source);
  const violations: string[] = [];
  visit(file, (node) => {
    if (
      !ts.isStringLiteral(node) &&
      !ts.isNoSubstitutionTemplateLiteral(node) &&
      !ts.isTemplateHead(node) &&
      !ts.isTemplateMiddle(node) &&
      !ts.isTemplateTail(node)
    ) {
      return;
    }
    for (const match of node.text.matchAll(CLASS_LITERAL)) {
      const name = match[1] ?? "";
      if (name === "outline-none") {
        if (allowList[fileName] === undefined) {
          violations.push(`${location(file, node)}: outline-none without FOCUS_RING`);
        }
      } else {
        violations.push(`${location(file, node)}: ${name} (use FOCUS_RING)`);
      }
    }
  });
  return violations;
}

/**
 * ui-kit files allowed a partial `opacity-*` on an element without text, with the reason
 * (docs/progress/m6-accessibility.md item 5: an opacity on text lowers its contrast below AA).
 */
const OPACITY_ALLOW_LIST: Readonly<Record<string, string>> = {
  "packages/ui-kit/src/pull-indicator.tsx":
    "the pull spinner is an icon without text, fading in as the finger pulls",
  "packages/ui-kit/src/tab-strip-tab.tsx":
    "the dragged tab's place while it moves; its name is read from the drag image",
};

/** Variants under which a dimmed control is allowed: it cannot be used, so contrast does not apply (WCAG 1.4.3). */
const OPACITY_VARIANTS = /^(?:(?:disabled|aria-disabled|read-only|group-disabled):)+$/;
const OPACITY_CLASS = /(?:^|\s)((?:[\w-]+:|\[[^\]\s]*\]:)*)opacity-([\w./-]+)(?=\s|$)/g;

/**
 * Partial opacities in a ui-kit source file outside disabled and read-only controls: `opacity-0`
 * and `opacity-100` (showing and hiding) are allowed, any other value dims text below its tested
 * contrast; dim with a colour token instead (`--fd-hidden-fg`).
 */
export function opacityViolations(
  fileName: string,
  source: string,
  allowList: Readonly<Record<string, string>> = OPACITY_ALLOW_LIST,
): string[] {
  if (allowList[fileName] !== undefined) return [];
  const file = parse(fileName, source);
  const violations: string[] = [];
  visit(file, (node) => {
    if (
      !ts.isStringLiteral(node) &&
      !ts.isNoSubstitutionTemplateLiteral(node) &&
      !ts.isTemplateHead(node) &&
      !ts.isTemplateMiddle(node) &&
      !ts.isTemplateTail(node)
    ) {
      return;
    }
    for (const match of node.text.matchAll(OPACITY_CLASS)) {
      const [, variants = "", value = ""] = match;
      if (value === "0" || value === "100") continue;
      if (variants !== "" && OPACITY_VARIANTS.test(variants)) continue;
      violations.push(`${location(file, node)}: ${variants}opacity-${value} (use a colour token)`);
    }
  });
  return violations;
}

/** Class tokens of the string literals in a source file, with their line. */
function classTokens(
  fileName: string,
  source: string,
): Array<{ readonly token: string; readonly at: string }> {
  const file = parse(fileName, source);
  const tokens: Array<{ token: string; at: string }> = [];
  visit(file, (node) => {
    if (
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
    ) {
      for (const token of node.text.split(/\s+/))
        if (token !== "") tokens.push({ token, at: location(file, node) });
    }
  });
  return tokens;
}

/** Splits a class into its variants and its utility at the top-level colons (`[&_svg]:x` keeps its brackets). */
function splitVariants(token: string): { readonly variants: readonly string[]; readonly utility: string } {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const char of token) {
    if (char === "[" || char === "(") depth += 1;
    if (char === "]" || char === ")") depth -= 1;
    if (char === ":" && depth === 0) {
      parts.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  return { variants: parts, utility: current };
}

const MOTION = /^(transition|animate)(?:$|-)/;

/**
 * Animations and transitions in a ui-kit source file without a reduced motion partner
 * (docs/progress/m6-accessibility.md item 15): each `transition*` or `animate-*` class needs a
 * `motion-reduce:transition-none` or `motion-reduce:animate-none` in the same file under the same
 * other variants (`fine:transition-shadow` needs `fine:motion-reduce:transition-none`). Classes
 * already under `motion-safe:` or `motion-reduce:` need none.
 */
export function reducedMotionViolations(fileName: string, source: string): string[] {
  const tokens = classTokens(fileName, source).map((entry) => ({ ...entry, ...splitVariants(entry.token) }));
  const key = (variants: readonly string[]) => [...variants].sort().join(":");
  const partners = new Set(
    tokens
      .filter(
        (entry) =>
          entry.variants.includes("motion-reduce") && /^(transition|animate)-none$/.test(entry.utility),
      )
      .map(
        (entry) => `${entry.utility}|${key(entry.variants.filter((variant) => variant !== "motion-reduce"))}`,
      ),
  );
  const violations: string[] = [];
  for (const entry of tokens) {
    const kind = MOTION.exec(entry.utility)?.[1];
    if (kind === undefined || entry.utility.endsWith("-none")) continue;
    if (entry.variants.some((variant) => variant === "motion-safe" || variant === "motion-reduce")) continue;
    if (!partners.has(`${kind}-none|${key(entry.variants)}`)) {
      const partner = [...entry.variants, "motion-reduce", `${kind}-none`].join(":");
      violations.push(`${entry.at}: ${entry.token} without ${partner}`);
    }
  }
  return violations;
}
