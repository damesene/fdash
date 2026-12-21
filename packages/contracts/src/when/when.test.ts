import { describe, expect, it } from "vitest";
import { checkWhen, formatWhenError } from "./when-check.ts";
import { evaluateWhen, type WhenValue } from "./when-evaluate.ts";
import { MAX_WHEN_DEPTH, MAX_WHEN_LENGTH, parseWhen, whenKeys } from "./when-parser.ts";

function run(source: string, context: Record<string, WhenValue> = {}): boolean {
  const parsed = parseWhen(source);
  if (!parsed.ok) throw new Error(`${parsed.error.message} at ${parsed.error.position}`);
  return evaluateWhen(parsed.value, (key) => context[key]);
}

function errorOf(source: string) {
  const parsed = parseWhen(source);
  if (parsed.ok) throw new Error(`'${source}' parsed`);
  return parsed.error;
}

describe("when clauses: evaluation", () => {
  it("compares numbers, strings and booleans", () => {
    const context = { n: 3, s: "dual", b: true };
    expect(run("n > 0", context)).toBe(true);
    expect(run("n >= 3 && n <= 3 && n < 4 && !(n > 3)", context)).toBe(true);
    expect(run("s == 'dual'", context)).toBe(true);
    expect(run('s != "single"', context)).toBe(true);
    expect(run("b == true", context)).toBe(true);
    expect(run("'a' < 'b'")).toBe(true);
    expect(run("n == 2.5 || n == -1")).toBe(false);
  });

  it("binds ! tighter than &&, and && tighter than ||", () => {
    expect(run("true || false && false")).toBe(true);
    expect(run("(true || false) && false")).toBe(false);
    expect(run("!false && false")).toBe(false);
    expect(run("!(false && false)")).toBe(true);
    expect(run("!!true")).toBe(true);
  });

  it("treats a key alone by truthiness", () => {
    const context = { zero: 0, one: 1, empty: "", text: "x", none: [], some: ["a"] };
    expect(["zero", "one", "empty", "text", "none", "some"].map((key) => run(key, context))).toEqual([
      false,
      true,
      false,
      true,
      false,
      true,
    ]);
  });

  it("tests membership of a value and of every element of a list", () => {
    expect(run("layout in ['dual', 'single']", { layout: "dual" })).toBe(true);
    expect(run("layout in ['single']", { layout: "dual" })).toBe(false);
    expect(run("exts in ['.zip']", { exts: [".zip"] })).toBe(true);
    expect(run("exts in ['.zip', '.jar']", { exts: [".zip", ".jar"] })).toBe(true);
    expect(run("exts in ['.zip']", { exts: [".zip", ".txt"] })).toBe(false);
    expect(run("exts in ['.zip']", { exts: [] })).toBe(false);
    expect(run("n in [1, 2]", { n: 2 })).toBe(true);
    expect(run("n in []", { n: 2 })).toBe(false);
  });

  it("compares lists element by element and values of different types as unequal", () => {
    expect(run("kinds == ['file']", { kinds: ["file"] })).toBe(true);
    expect(run("kinds == ['file', 'directory']", { kinds: ["file"] })).toBe(false);
    expect(run("kinds == 'file'", { kinds: ["file"] })).toBe(false);
    expect(run("n == '1'", { n: 1 })).toBe(false);
    expect(run("n != '1'", { n: 1 })).toBe(true);
    expect(run("n < 'z'", { n: 1 })).toBe(false);
  });

  it("evaluates every comparison with an unknown key to false", () => {
    for (const source of ["missing", "missing == 1", "missing != 1", "missing < 1", "missing in [1]"]) {
      expect(run(source)).toBe(false);
    }
    expect(run("!missing")).toBe(true);
  });
});

describe("when clauses: syntax errors", () => {
  it.each([
    ["selectionCount >", "Unexpected end of the clause", 16],
    ["a && && b", "Unexpected '&&'", 5],
    ["(a", "Expected ')'", 2],
    ["a b", "Unexpected 'b'", 2],
    ["'open", "Unterminated string", 0],
    ["a == 'x\\n'", "Unknown escape in string (only \\\\, \\' and \\\" are allowed)", 7],
    ["a = 1", "Unexpected character '='", 2],
    ["a in 'x'", "Expected a list after 'in'", 5],
    ["a in [b]", "A list holds only strings, numbers and booleans", 6],
    ["a in [1 2]", "Expected ',' or ']'", 8],
    ["1 < a < 3", "Comparisons do not chain; use '&&' or parentheses", 6],
    ["a $ b", "Unexpected character '$'", 2],
    ["", "Unexpected end of the clause", 0],
  ])("'%s' fails with '%s' at %i", (source, message, position) => {
    expect(errorOf(source)).toEqual({ message, position });
  });

  it("limits the length and the nesting", () => {
    expect(errorOf("a".repeat(MAX_WHEN_LENGTH + 1)).message).toMatch(/at most/);
    expect(errorOf(`${"(".repeat(MAX_WHEN_DEPTH + 2)}a${")".repeat(MAX_WHEN_DEPTH + 2)}`).message).toMatch(
      /nests at most/,
    );
    expect(errorOf("!".repeat(MAX_WHEN_DEPTH + 2)).message).toMatch(/nests at most/);
  });
});

describe("when clauses: keys", () => {
  it("lists the keys a clause reads, once each", () => {
    const parsed = parseWhen("a > 0 && (b || !a) && c in ['x'] && 'k' == d");
    expect(parsed.ok && whenKeys(parsed.value)).toEqual(["a", "b", "c", "d"]);
  });

  it("checks a manifest's clause: syntax errors fail, unknown keys are reported", () => {
    expect(checkWhen("selectionCount > 0 && targetExtensions in ['.zip'] && fancy")).toEqual({
      ok: true,
      unknownKeys: ["fancy"],
    });
    const failed = checkWhen("selectionCount >");
    expect(failed.ok).toBe(false);
    if (!failed.ok) {
      expect(formatWhenError("selectionCount >", failed.error)).toBe(
        "when 'selectionCount >': Unexpected end of the clause at position 16",
      );
    }
  });
});
