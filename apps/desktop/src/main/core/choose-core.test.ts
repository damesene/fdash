import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { chooseCore } from "./choose-core.ts";

const app = { env: {}, packagedCore: undefined, appDir: "app", platform: "linux" } as const;

describe("chooseCore", () => {
  it("is the Node core unless asked", () => {
    expect(chooseCore(app)).toEqual({ kind: "node" });
    expect(chooseCore({ ...app, env: { FDASH_DESKTOP_CORE: "node" } })).toEqual({ kind: "node" });
    expect(() => chooseCore({ ...app, env: { FDASH_DESKTOP_CORE: "go" } })).toThrow("node or rust");
  });

  it("finds the Rust core in the repository, or where it is said to be", () => {
    const env = { FDASH_DESKTOP_CORE: "rust" };
    const built = join("app", "rust", "target", "debug", "fdash-server");
    expect(chooseCore({ ...app, env })).toEqual({ kind: "rust", executable: built });
    const named = { ...env, FDASH_DESKTOP_CORE_EXECUTABLE: "other" };
    expect(chooseCore({ ...app, env: named })).toEqual({ kind: "rust", executable: "other" });
  });

  it("runs the core it was packaged with, and only its own executable", () => {
    const env = { FDASH_DESKTOP_CORE_EXECUTABLE: "other" };
    const rust = { ...app, env, packagedCore: "rust", platform: "win32" } as const;
    expect(chooseCore(rust)).toEqual({ kind: "rust", executable: join("app", "fdash-server.exe") });
    expect(chooseCore({ ...app, env, packagedCore: "node" })).toEqual({ kind: "node" });
  });

  it("refuses to run another core than the packaged one", () => {
    const env = { FDASH_DESKTOP_CORE: "rust" };
    expect(() => chooseCore({ ...app, env, packagedCore: "node" })).toThrow("this app has the node core");
    expect(chooseCore({ ...app, env, packagedCore: "rust" }).kind).toBe("rust");
  });
});
