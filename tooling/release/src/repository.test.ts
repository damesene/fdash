import { API_VERSION, pluginRuntime } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { parseReleaseTag, parseVersion } from "./release-tag.ts";
import {
  apiVersionIn,
  readApiVersion,
  readFingerprintRelease,
  readPackageVersion,
  readPluginApiVersion,
} from "./repository.ts";

describe("release sources", () => {
  it("reads the API version the contracts declare", async () => {
    expect(await readApiVersion()).toBe(API_VERSION);
    expect(apiVersionIn('export const API_VERSION = "1.2.3";\n')).toBe("1.2.3");
  });

  it("finds the fingerprint of the version of each API", async () => {
    const version = await readPluginApiVersion();
    expect(version).toBe(pluginRuntime.PLUGIN_API_VERSION);
    const releases = [
      await readFingerprintRelease("plugin", version),
      await readFingerprintRelease("http", API_VERSION),
    ];
    for (const release of releases) if (release !== null) expect(parseReleaseTag(release)).toBeDefined();
    await expect(readFingerprintRelease("http", "0.0.1")).rejects.toThrow("0.0.1.json");
  });

  it("keeps the release version in package.json a semantic version a tag can name", async () => {
    expect(parseVersion(await readPackageVersion())).toBeDefined();
  });
});
