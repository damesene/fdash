import { describe, expect, it } from "vitest";
import {
  compareVersions,
  HIGHEST_MAJOR_VERSION,
  parseReleaseTag,
  parseVersion,
  releaseTagProblem,
  unmarkedApiProblem,
} from "./release-tag.ts";

function version(text: string) {
  const parsed = parseVersion(text);
  if (parsed === undefined) throw new Error(`not a version: ${text}`);
  return parsed;
}

describe("release tags", () => {
  it("tells the server line from the desktop line", () => {
    expect(parseReleaseTag("v0.9.0")).toMatchObject({ line: "server", version: { text: "0.9.0" } });
    expect(parseReleaseTag("desktop-v0.1.0")).toMatchObject({ line: "desktop", version: { text: "0.1.0" } });
    expect(parseReleaseTag("v1.0.0-rc.1")).toMatchObject({ version: { prerelease: ["rc", "1"] } });
  });

  it("ignores milestone tags and incomplete versions", () => {
    for (const text of [
      "m5-done",
      "backup/pre-rewrite-m0-done",
      "v1",
      "v1.0",
      "v01.0.0",
      "1.0.0",
      "v1.0.0+build",
    ])
      expect(parseReleaseTag(text)).toBeUndefined();
  });

  it("orders versions by semantic version precedence", () => {
    const ordered = [
      "0.9.0-alpha",
      "0.9.0-alpha.1",
      "0.9.0-alpha.beta",
      "0.9.0-beta.2",
      "0.9.0-beta.11",
      "0.9.0-rc.1",
      "0.9.0",
      "0.10.0",
      "1.0.0",
    ];
    for (let index = 1; index < ordered.length; index += 1)
      expect(compareVersions(version(ordered[index - 1] ?? ""), version(ordered[index] ?? ""))).toBeLessThan(
        0,
      );
    expect(compareVersions(version("1.2.3"), version("1.2.3"))).toBe(0);
  });

  it("refuses 1.0 and above on both lines until the owner decides it", () => {
    // Owner decision 2026-12-25. Changing the constant changes this line too, on purpose.
    expect(HIGHEST_MAJOR_VERSION).toBe(0);
    for (const text of ["1.0.0", "1.0.0-rc.1", "2.3.4"]) {
      const versions = { server: text, desktop: text };
      expect(releaseTagProblem(`v${text}`, versions)).toContain("only when the owner decides it");
      expect(releaseTagProblem(`desktop-v${text}`, versions)).toContain("only when the owner decides it");
    }
    expect(releaseTagProblem("v0.10.0", { server: "0.10.0", desktop: "0.1.0" })).toBeUndefined();
  });

  it("accepts a tag only when it names the version of its line", () => {
    const versions = { server: "0.9.0", desktop: "0.1.0" };
    expect(releaseTagProblem("v0.9.0", versions)).toBeUndefined();
    expect(releaseTagProblem("v0.9.0-rc.1", { ...versions, server: "0.9.0-rc.1" })).toBeUndefined();
    expect(releaseTagProblem("v0.9.1", versions)).toContain('in package.json: set "version" to 0.9.1');
    expect(releaseTagProblem("desktop-v0.1.0", versions)).toBeUndefined();
    expect(releaseTagProblem("desktop-v0.9.0", versions)).toContain(
      'in apps/desktop/package.json: set "version" to 0.9.0',
    );
    expect(releaseTagProblem("m6-done", versions)).toContain("not a release tag");
  });

  it("accepts a tag only when the versions of the APIs may no longer change", () => {
    expect(unmarkedApiProblem("v0.9.1", { "plugin API": "v0.9.0", "HTTP API": "v0.9.1" })).toBeUndefined();
    expect(unmarkedApiProblem("v0.9.1", { "plugin API": "v0.9.0", "HTTP API": null })).toMatch(
      /\(HTTP API\): run pnpm api:update --release v0\.9\.1 /,
    );
  });
});
