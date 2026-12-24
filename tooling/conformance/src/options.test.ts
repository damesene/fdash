import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parseOptions } from "./options.ts";

describe("conformance options", () => {
  it("runs the Rust core unless told otherwise, with the worker of the same core", () => {
    expect(parseOptions([]).target).toEqual({ core: "rust", worker: "rust" });
    expect(parseOptions(["--core", "node"]).target).toEqual({ core: "node", worker: "node" });
    expect(parseOptions(["--core", "node", "--worker", "rust"]).target).toEqual({
      core: "node",
      worker: "rust",
    });
    expect(parseOptions(["--core", "rust", "--worker", "node"]).target).toEqual({
      core: "rust",
      worker: "node",
    });
  });

  it("takes another Node for the plugins", () => {
    const { node } = parseOptions(["--node", "some/node"]).target;
    expect(node).toEqual({ path: resolve("some/node"), electron: false });
  });

  it("runs the cases with bad disks only when told", () => {
    expect(parseOptions([]).faults).toBe(false);
    expect(parseOptions(["--core", "rust", "--faults"]).faults).toBe(true);
    expect(() => parseOptions(["--packaged", "app", "--faults"])).toThrow("--faults");
  });

  it("takes the core and the Node of a packaged desktop app", () => {
    const { core, worker, node, executable } = parseOptions(["--packaged", "app"]).target;
    expect([core, worker]).toEqual(["rust", "rust"]);
    const suffix = process.platform === "win32" ? ".exe" : "";
    expect(executable).toBe(resolve(`app/core/fdash-server${suffix}`));
    expect(node?.path).toBe(resolve(`app/node/node${suffix}`));
  });

  it("runs plugins on Electron only under the Node core", () => {
    for (const rust of [
      ["--core", "rust"],
      ["--worker", "rust"],
    ]) {
      expect(() => parseOptions([...rust, "--node", "electron"])).toThrow("Only the Node core");
    }
  });

  it("passes the rest to Vitest", () => {
    expect(parseOptions(["--core", "node", "health"]).vitestArgs).toEqual(["health"]);
    expect(parseOptions(["--", "-t", "version"]).vitestArgs).toEqual(["-t", "version"]);
  });

  it("refuses an unknown core or worker", () => {
    expect(() => parseOptions(["--core", "go"])).toThrow("--core must be rust or node");
    expect(() => parseOptions(["--worker", "go"])).toThrow("--worker must be rust or node");
  });
});
