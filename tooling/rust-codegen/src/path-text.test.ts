import { readFileSync } from "node:fs";
import { join } from "node:path";
import { formatSegmentDisplay, formatSegmentText, type PathSegmentDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { REPOSITORY_ROOT } from "./sources.ts";

/** The names and texts that `file` lists for the function `name`. */
function vectors(file: string, name: string): readonly (readonly [string, string])[] {
  return readFileSync(join(REPOSITORY_ROOT, "rust/vectors/domain", file), "utf8")
    .split("\n")
    .filter((line) => line.startsWith(`["${name}",`))
    .map((line) => {
      const [, input, output] = JSON.parse(line) as [string, string, string];
      return [input, output];
    });
}

/**
 * The wire form of a name in the vectors, where U+DC80 to U+DCFF stand for bytes that are not UTF-8.
 * `undefined` for what is no name: any other half of a pair, or bytes that are UTF-8 after all.
 */
function segment(name: string): PathSegmentDto | undefined {
  const parts = name.split(/([\udc80-\udcff]+)/u);
  if (parts.length === 1) return name.isWellFormed() ? name : undefined;
  const bytes = parts.map((part, at) =>
    at % 2 === 1 ? Buffer.from([...part].map((byte) => byte.charCodeAt(0) - 0xdc00)) : Buffer.from(part),
  );
  const isName = parts.every((part, at) =>
    at % 2 === 1 ? /^\ufffd+$/u.test(new TextDecoder().decode(bytes[at])) : part.isWellFormed(),
  );
  return isName ? { bytes: Buffer.concat(bytes).toString("base64") } : undefined;
}

/** Clients build addresses from the contracts alone, and the Rust core reads them with its own rules. */
describe("the text of a name in the contracts", () => {
  it.each([
    ["paths.jsonl", "encodeSegment", formatSegmentText],
    ["names.jsonl", "displayName", formatSegmentDisplay],
  ] as const)("is the one the core writes (%s, %s)", (file, name, format) => {
    const names = vectors(file, name).flatMap(([input, text]) => {
      const wire = segment(input);
      return wire === undefined ? [] : [{ wire, text }];
    });
    expect(names.length).toBeGreaterThan(50);
    expect(names.map(({ wire }) => ({ wire, text: format(wire) }))).toEqual(names);
  });
});
