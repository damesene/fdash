import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MINIMUM_NODE, nodeTooOld } from "./node-version.ts";

describe("nodeTooOld", () => {
  it("refuses what is older than the oldest safe version", () => {
    for (const version of ["26.14.9", "26.9.0", "25.99.99", "nonsense"])
      expect(nodeTooOld(version)).toContain(`this is ${version}`);
    for (const version of [MINIMUM_NODE, "26.15.1", "26.16.0", "27.0.0-alpha.0.5.0"])
      expect(nodeTooOld(version)).toBeUndefined();
  });

  it("names the version the repository asks for", () => {
    const manifest = new URL("../../../package.json", import.meta.url);
    const { engines } = JSON.parse(readFileSync(manifest, "utf8")) as { engines: { node: string } };
    expect(engines.node).toBe(`>=${MINIMUM_NODE}`);
  });
});
