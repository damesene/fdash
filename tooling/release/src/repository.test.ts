import { API_VERSION } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { parseVersion } from "./release-tag.ts";
import { apiVersionIn, readApiVersion, readPackageVersion } from "./repository.ts";

describe("release sources", () => {
  it("reads the API version the contracts declare", async () => {
    expect(await readApiVersion()).toBe(API_VERSION);
    expect(apiVersionIn('export const API_VERSION = "1.2.3";\n')).toBe("1.2.3");
  });

  it("keeps the release version in package.json a semantic version a tag can name", async () => {
    expect(parseVersion(await readPackageVersion())).toBeDefined();
  });
});
