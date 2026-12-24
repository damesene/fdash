import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { chooseCore } from "./choose-core.ts";

const app = { env: {}, packaged: false, appDir: "app", platform: "linux" } as const;

describe("chooseCore", () => {
  it("is the Rust core unless the Node core is asked for", () => {
    expect(chooseCore(app).kind).toBe("rust");
    expect(chooseCore({ ...app, env: { FDASH_DESKTOP_CORE: "node" } })).toEqual({ kind: "node" });
    expect(() => chooseCore({ ...app, env: { FDASH_DESKTOP_CORE: "go" } })).toThrow("node or rust");
  });

  it("finds the Rust core in the repository, or where it is said to be", () => {
    const built = join("app", "rust", "target", "debug", "fdash-server");
    expect(chooseCore(app)).toEqual({ kind: "rust", executable: built });
    const named = { FDASH_DESKTOP_CORE_EXECUTABLE: "other" };
    expect(chooseCore({ ...app, env: named })).toEqual({ kind: "rust", executable: "other" });
  });

  it("runs in a package only the executable of that package", () => {
    const env = { FDASH_DESKTOP_CORE_EXECUTABLE: "other" };
    const packaged = { ...app, env, packaged: true, platform: "win32" } as const;
    expect(chooseCore(packaged)).toEqual({ kind: "rust", executable: join("app", "fdash-server.exe") });
  });

  it("refuses in a package to run another core than its own", () => {
    const packaged = { ...app, packaged: true } as const;
    expect(() => chooseCore({ ...packaged, env: { FDASH_DESKTOP_CORE: "node" } })).toThrow(
      "this app has the Rust core",
    );
    expect(chooseCore({ ...packaged, env: { FDASH_DESKTOP_CORE: "rust" } }).kind).toBe("rust");
  });
});
