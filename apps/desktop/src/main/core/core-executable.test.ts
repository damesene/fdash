import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { coreExecutable } from "./core-executable.ts";

const app = { env: {}, packaged: false, appDir: "app", platform: "linux" } as const;

describe("coreExecutable", () => {
  it("is cargo's build in the repository, or where it is said to be", () => {
    expect(coreExecutable(app)).toBe(join("app", "rust", "target", "debug", "fdash-server"));
    expect(coreExecutable({ ...app, env: { FDASH_DESKTOP_CORE_EXECUTABLE: "other" } })).toBe("other");
  });

  it("is in a package only the one of that package", () => {
    const env = { FDASH_DESKTOP_CORE_EXECUTABLE: "other" };
    const packaged = { ...app, env, packaged: true, platform: "win32" } as const;
    expect(coreExecutable(packaged)).toBe(join("app", "fdash-server.exe"));
  });
});
