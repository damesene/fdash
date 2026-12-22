import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { compareVersions, isValidRange, parseVersion, satisfiesRange } from "./semver.ts";

const versionArb = fc
  .tuple(fc.nat(20), fc.nat(20), fc.nat(20), fc.option(fc.constantFrom("alpha", "beta.1", "0", "rc.2")))
  .map(([major, minor, patch, pre]) => `${major}.${minor}.${patch}${pre === null ? "" : `-${pre}`}`);

describe("semantic versions", () => {
  it("parses releases, pre-releases and build metadata, and refuses anything else", () => {
    expect(parseVersion("1.2.3")).toEqual({ major: 1, minor: 2, patch: 3, prerelease: [] });
    expect(parseVersion("0.1.0-beta.2+build.5")).toEqual({
      major: 0,
      minor: 1,
      patch: 0,
      prerelease: ["beta", "2"],
    });
    for (const bad of ["1.2", "01.2.3", "v1.2.3", "1.2.3.4", "", "1.2.x"]) {
      expect(parseVersion(bad), bad).toBeUndefined();
    }
  });

  it("orders versions as semver does", () => {
    const sorted = [
      "0.9.9",
      "1.0.0-alpha",
      "1.0.0-alpha.1",
      "1.0.0-beta",
      "1.0.0-beta.2",
      "1.0.0-beta.11",
      "1.0.0",
      "1.0.1",
      "1.10.0",
      "2.0.0",
    ];
    const parsed = sorted.map((text) => parseVersion(text));
    for (let index = 1; index < parsed.length; index += 1) {
      const [a, b] = [parsed[index - 1], parsed[index]];
      if (a === undefined || b === undefined) throw new Error("unparsed");
      expect(compareVersions(a, b), `${sorted[index - 1]} < ${sorted[index]}`).toBeLessThan(0);
      expect(compareVersions(b, a)).toBeGreaterThan(0);
    }
  });

  it("compares antisymmetrically and reflexively", async () => {
    await fc.assert(
      fc.property(versionArb, versionArb, (left, right) => {
        const [a, b] = [parseVersion(left), parseVersion(right)];
        if (a === undefined || b === undefined) return false;
        return (
          Math.sign(compareVersions(a, b)) === -Math.sign(compareVersions(b, a)) &&
          compareVersions(a, a) === 0
        );
      }),
    );
  });
});

describe("version ranges", () => {
  it.each([
    ["^0.1.0", "0.1.0", true],
    ["^0.1.0", "0.1.9", true],
    ["^0.1.0", "0.2.0", false],
    ["^0.1.0", "0.0.9", false],
    ["^0.0.3", "0.0.4", false],
    ["^1.2.3", "1.9.0", true],
    ["^1.2.3", "2.0.0-alpha", false],
    ["~1.2.3", "1.2.9", true],
    ["~1.2.3", "1.3.0", false],
    ["1.2.3", "1.2.3", true],
    ["=1.2.3", "1.2.4", false],
    [">=0.1.0 <0.3.0", "0.2.5", true],
    [">=0.1.0 <0.3.0", "0.3.0", false],
    [">0.1.0", "0.1.0", false],
    ["<=0.1.0", "0.1.0", true],
    ["^0.1.0 || ^1.0.0", "1.4.0", true],
    ["^0.1.0 || ^1.0.0", "0.5.0", false],
    ["*", "7.0.0", true],
  ])("%s with %s is %s", (range, version, expected) => {
    expect(isValidRange(range)).toBe(true);
    expect(satisfiesRange(version, range)).toBe(expected);
  });

  it("refuses ranges outside the supported grammar", () => {
    for (const bad of ["", "latest", "^0.1", "1.x", ">= 1.0.0", "^1.0.0 ||", "file:../sdk"]) {
      expect(isValidRange(bad), bad).toBe(false);
      expect(satisfiesRange("1.0.0", bad)).toBe(false);
    }
  });

  it("a caret range always contains its own base version", async () => {
    await fc.assert(fc.property(versionArb, (version) => satisfiesRange(version, `^${version}`)));
  });
});
