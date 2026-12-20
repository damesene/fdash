import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * One source of truth for sizes: the row sizes in `packages/ui-kit/src/density.ts` (which the
 * virtualised list needs as numbers) are the `--fd-*` tokens of `theme.css` (which the classes
 * use). Both files are read as text here because ui-kit has no Node APIs.
 */

const repo = join(fileURLToPath(new URL(".", import.meta.url)), "../../..");
const read = (file: string) => readFileSync(join(repo, "packages/ui-kit/src", file), "utf8");
const theme = read("theme.css").replace(/\/\*[\s\S]*?\*\//g, "");

type Numbers = { readonly [key: string]: number | Numbers };

/** The value of an object literal of numbers (nested), as data. */
function literal(node: ts.Expression): Numbers | number {
  if (ts.isNumericLiteral(node)) return Number(node.text);
  if (!ts.isObjectLiteralExpression(node)) throw new Error(`not a literal: ${node.getText()}`);
  return Object.fromEntries(
    node.properties.map((property) => {
      if (!ts.isPropertyAssignment(property)) throw new Error(`not a property: ${property.getText()}`);
      return [property.name.getText(), literal(property.initializer)];
    }),
  );
}

/** The exported constants of density.ts. */
function densityConstants(): Readonly<Record<string, Numbers | number>> {
  const file = ts.createSourceFile("density.ts", read("density.ts"), ts.ScriptTarget.Latest, true);
  const constants: Record<string, Numbers | number> = {};
  for (const statement of file.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (declaration.initializer !== undefined) {
        constants[declaration.name.getText(file)] = literal(declaration.initializer);
      }
    }
  }
  return constants;
}

/** The `--fd-*` pixel values a rule of theme.css sets, by the rule's selector. */
function tokens(selector: string): Readonly<Record<string, number>> {
  const start = theme.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`theme.css has no rule ${selector}`);
  const body = theme.slice(start, theme.indexOf("}", start));
  return Object.fromEntries(
    [...body.matchAll(/(--fd-[\w-]+):\s*(\d+)px;/g)].map(([, name = "", value = ""]) => [
      name,
      Number(value),
    ]),
  );
}

function metricsOf(values: Readonly<Record<string, number>>) {
  return {
    rowHeight: values["--fd-row-height"],
    twoLineRowHeight: values["--fd-row2-height"],
    rowIconSize: values["--fd-row-icon-size"],
  };
}

describe("density tokens", () => {
  const constants = densityConstants();
  const fine = tokens(":root");
  const compact = tokens('[data-input="coarse"]');
  const comfortable = { ...compact, ...tokens('[data-input="coarse"][data-density="comfortable"]') };

  it("are the numbers of density.ts for fine input and both coarse densities", () => {
    expect(metricsOf(fine)).toEqual(constants.FINE_METRICS);
    expect({ compact: metricsOf(compact), comfortable: metricsOf(comfortable) }).toEqual(
      constants.COARSE_METRICS,
    );
  });

  it("give the action bar's slot as the touch hit area: a control and the gap after it", () => {
    expect(constants.ACTION_BAR_SLOT_PX).toBe(compact["--fd-hit-area"]);
    expect(constants.ACTION_BAR_SLOT_PX).toBe(
      (compact["--fd-control-height"] ?? 0) + (compact["--fd-control-gap"] ?? 0),
    );
    expect(comfortable["--fd-hit-area"]).toBe(constants.ACTION_BAR_SLOT_PX);
  });

  it("keep the touch hit area at 44 px, the row icon's target at 48 px or more, controls at 36 px or less", () => {
    expect(compact["--fd-hit-area"]).toBe(44);
    expect(compact["--fd-row-icon-hit"]).toBeGreaterThanOrEqual(48);
    expect(compact["--fd-control-height"]).toBeLessThanOrEqual(36);
  });

  it("are all known to the class merge of cn() (THEME_SPACING, THEME_TEXT in cn.ts)", () => {
    const listed = (name: string) =>
      [
        ...(read("cn.ts").match(new RegExp(`${name} = \\[([^\\]]*)\\]`))?.[1] ?? "").matchAll(/"([\w-]+)"/g),
      ].map((match) => match[1]);
    const declared = (prefix: string) =>
      [...theme.matchAll(new RegExp(`--${prefix}-([\\w-]+):`, "g"))].map((match) => match[1]);
    expect(new Set(listed("THEME_SPACING"))).toEqual(new Set(declared("spacing")));
    expect(new Set(listed("THEME_TEXT"))).toEqual(new Set(declared("text")));
  });

  it("give the phone's path row the height of density.ts in both densities", () => {
    expect(compact["--fd-pathbar-height"]).toBe(constants.PATH_ROW_HEIGHT_PX);
    expect(comfortable["--fd-pathbar-height"]).toBe(constants.PATH_ROW_HEIGHT_PX);
  });

  it("give a dual-layout panel the same smallest width in both", () => {
    expect(fine["--fd-panel-min-width"]).toBe(constants.PANEL_MIN_WIDTH_PX);
  });

  it("fail when a constant and its token differ", () => {
    expect(metricsOf({ ...fine, "--fd-row-height": 30 })).not.toEqual(constants.FINE_METRICS);
  });
});
