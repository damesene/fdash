import { describe, expect, it } from "vitest";
import {
  compareVersions,
  parseReleaseTag,
  parseVersion,
  previousTag,
  serverTagProblem,
} from "./release-tag.ts";

function version(text: string) {
  const parsed = parseVersion(text);
  if (parsed === undefined) throw new Error(`not a version: ${text}`);
  return parsed;
}

function tag(text: string) {
  const parsed = parseReleaseTag(text);
  if (parsed === undefined) throw new Error(`not a release tag: ${text}`);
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

  it("starts the notes at the previous tag of the same line", () => {
    const tags = ["m5-done", "v0.8.0", "v0.9.0-rc.1", "v0.9.0-rc.2", "desktop-v0.2.0", "v0.10.0"];
    expect(previousTag(tag("v0.9.0-rc.2"), tags)?.tag).toBe("v0.9.0-rc.1");
    // A final release skips the pre-releases before it.
    expect(previousTag(tag("v0.9.0"), tags)?.tag).toBe("v0.8.0");
    expect(previousTag(tag("v0.8.0"), tags)).toBeUndefined();
    expect(previousTag(tag("desktop-v0.3.0"), tags)?.tag).toBe("desktop-v0.2.0");
    expect(previousTag(tag("desktop-v0.1.0"), tags)).toBeUndefined();
  });

  it("accepts only a server tag naming the package.json version", () => {
    expect(serverTagProblem("v0.9.0", "0.9.0")).toBeUndefined();
    expect(serverTagProblem("v0.9.0-rc.1", "0.9.0-rc.1")).toBeUndefined();
    expect(serverTagProblem("v0.9.1", "0.9.0")).toContain('set "version" to 0.9.1');
    expect(serverTagProblem("desktop-v0.1.0", "0.1.0")).toContain("not a server tag");
    expect(serverTagProblem("m6-done", "0.9.0")).toContain("not a release tag");
  });
});
