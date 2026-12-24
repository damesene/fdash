import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { chooseCore } from "./choose-core.ts";

const app = { env: {}, packaged: false, appDir: "app", platform: "linux" } as const;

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

  it("runs only its own executable when packaged", () => {
    const env = { FDASH_DESKTOP_CORE: "rust", FDASH_DESKTOP_CORE_EXECUTABLE: "other" };
    const choice = chooseCore({ ...app, env, packaged: true, platform: "win32" });
    expect(choice).toEqual({ kind: "rust", executable: join("app", "fdash-server.exe") });
  });
});
