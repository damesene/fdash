import { describe, expect, it } from "vitest";
import { parseOptions } from "./options.ts";

describe("conformance options", () => {
  it("runs the Node core unless told otherwise, with the worker of the same core", () => {
    expect(parseOptions([]).target).toEqual({ core: "node", worker: "node" });
    expect(parseOptions(["--core", "rust"]).target).toEqual({ core: "rust", worker: "rust" });
    expect(parseOptions(["--core", "node", "--worker", "rust"]).target).toEqual({
      core: "node",
      worker: "rust",
    });
  });

  it("passes the rest to Vitest", () => {
    expect(parseOptions(["--core", "node", "health"]).vitestArgs).toEqual(["health"]);
    expect(parseOptions(["--", "-t", "version"]).vitestArgs).toEqual(["-t", "version"]);
  });

  it("refuses an unknown core and a pair that does not exist", () => {
    expect(() => parseOptions(["--core", "go"])).toThrow("--core must be node or rust");
    expect(() => parseOptions(["--core", "rust", "--worker", "node"])).toThrow("own executable");
  });
});
