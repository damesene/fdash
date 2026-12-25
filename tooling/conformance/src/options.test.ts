import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { isComplete, parseOptions } from "./options.ts";

describe("conformance options", () => {
  it("runs the build of the repository unless told otherwise", () => {
    expect(parseOptions([]).target).toEqual({});
  });

  it("takes another Node for the plugins", () => {
    const { node } = parseOptions(["--node", "some/node"]).target;
    expect(node).toEqual({ path: resolve("some/node") });
  });

  it("runs the cases with bad disks only when told", () => {
    expect(parseOptions([]).faults).toBe(false);
    expect(parseOptions(["--faults"]).faults).toBe(true);
    expect(() => parseOptions(["--packaged", "app", "--faults"])).toThrow("--faults");
  });

  it("takes the core and the Node of a packaged desktop app", () => {
    const { node, executable } = parseOptions(["--packaged", "app"]).target;
    const suffix = process.platform === "win32" ? ".exe" : "";
    expect(executable).toBe(resolve(`app/core/fdash-server${suffix}`));
    expect(node?.path).toBe(resolve(`app/node/node${suffix}`));
  });

  it("passes the rest to Vitest", () => {
    expect(parseOptions(["--faults", "health"]).vitestArgs).toEqual(["health"]);
    expect(parseOptions(["--", "-t", "version"]).vitestArgs).toEqual(["-t", "version"]);
  });

  it("asks for every part of the API only of a run of every case", () => {
    const complete = (...argv: string[]) => isComplete(parseOptions(argv));
    expect([complete(), complete("--without-template"), complete("--node", "node")]).toEqual([
      true,
      true,
      true,
    ]);
    expect([complete("health"), complete("--", "-t", "version"), complete("--faults")]).toEqual([
      false,
      false,
      false,
    ]);
  });

  it("refuses an option it does not know", () => {
    expect(() => parseOptions(["--core", "node"])).toThrow("--core");
  });
});
