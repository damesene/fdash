import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTempDir, type TempDir } from "../test-support/temp-dir.ts";
import { loadConfig, parseCompactRoots, toInstanceConfig } from "./load-config.ts";

describe("loadConfig", () => {
  let dir: TempDir;
  let file: string;

  beforeEach(() => {
    dir = createTempDir("config");
    file = join(dir.path, "fdash.yaml");
  });

  afterEach(() => dir.remove());

  it("reads fdash.yaml and fills defaults", async () => {
    writeFileSync(file, "roots:\n  - id: media\n    path: /data/media\n");
    const result = await loadConfig({ file, env: {} });
    expect(result.ok && result.config.roots).toEqual([{ id: "media", path: "/data/media", writable: true }]);
    expect(result.ok && result.config.server.host).toBe("127.0.0.1");
  });

  it("migrates a file without a version, accepts version 1 and refuses newer versions", async () => {
    writeFileSync(file, "roots:\n  - id: media\n    path: /data/media\n");
    const legacy = await loadConfig({ file, env: {} });
    expect(legacy.ok && legacy.config.version).toBe(1);
    writeFileSync(file, "version: 1\nroots:\n  - id: media\n    path: /data/media\n");
    const current = await loadConfig({ file, env: {} });
    expect(current.ok && current.config.version).toBe(1);
    writeFileSync(file, "version: 2\nroots:\n  - id: media\n    path: /data/media\n");
    const newer = await loadConfig({ file, env: {} });
    expect(!newer.ok && newer.error.message).toMatch(/version 2.*reads version 1/);
  });

  it("rejects duplicate root ids, a rule JSON Schema cannot state", async () => {
    writeFileSync(file, "roots:\n  - id: a\n    path: /a\n  - id: a\n    path: /b\n");
    const result = await loadConfig({ file, env: {} });
    expect(!result.ok && result.error.message).toContain("Duplicate root id 'a'");
  });

  it("lets environment variables override individual keys", async () => {
    writeFileSync(file, "server:\n  port: 9000\nroots:\n  - id: media\n    path: /data/media\n");
    const result = await loadConfig({
      file,
      env: {
        FDASH_HOST: "0.0.0.0",
        FDASH_PORT: "8081",
        FDASH_PUBLIC_URL: "https://files.example.org",
        FDASH_LOG_LEVEL: "debug",
      },
    });
    expect(result.ok && result.config.server).toEqual({
      host: "0.0.0.0",
      port: 8081,
      publicUrl: "https://files.example.org",
      logLevel: "debug",
    });
  });

  it("reads Windows name rules from the compact FDASH_ROOTS form (G45)", () => {
    expect(parseCompactRoots("nas=/data/nas:rw:windows,ro=/data/ro:ro,plain=/p")).toEqual({
      ok: true,
      value: [
        { id: "nas", path: "/data/nas", writable: true, windowsNames: true },
        { id: "ro", path: "/data/ro", writable: false },
        { id: "plain", path: "/p", writable: true },
      ],
    });
  });

  it("works without a file when FDASH_ROOTS provides the roots", async () => {
    const result = await loadConfig({
      file,
      env: { FDASH_ROOTS: "media=/data/media:rw,backup=/data/backup:ro" },
    });
    expect(result.ok && result.config.roots).toEqual([
      { id: "media", path: "/data/media", writable: true },
      { id: "backup", path: "/data/backup", writable: false },
    ]);
  });

  it("names the file and every problem when the configuration is invalid", async () => {
    writeFileSync(file, "roots:\n  - id: Media\n    path: /m\nsrever: {}\n");
    const result = await loadConfig({ file, env: {} });
    expect(result.ok).toBe(false);
    const message = result.ok ? "" : result.error.message;
    expect(message).toContain(file);
    expect(message).toContain("roots.0.id");
    expect(message).toContain("srever");
  });

  it("rejects broken YAML and non-mapping documents with a clear message", async () => {
    writeFileSync(file, "roots: [unclosed");
    const broken = await loadConfig({ file, env: {} });
    expect(broken.ok ? "" : broken.error.message).toContain("not valid YAML");
    writeFileSync(file, "- a\n- b\n");
    const list = await loadConfig({ file, env: {} });
    expect(list.ok ? "" : list.error.message).toContain("mapping");
  });

  it("rejects a non-numeric port override", async () => {
    const result = await loadConfig({ file, env: { FDASH_ROOTS: "m=/m", FDASH_PORT: "eighty" } });
    expect(result.ok ? "" : result.error.message).toContain("FDASH_PORT");
  });

  it("requires roots from somewhere", async () => {
    const result = await loadConfig({ file, env: {} });
    expect(result.ok ? "" : result.error.message).toContain("roots");
  });
  it("refuses a relative root path by the platform's rules (W8)", async () => {
    writeFileSync(file, 'roots:\n  - id: media\n    path: "C:\\\\data"\n');
    const windows = await loadConfig({ file, env: {}, platform: "win32" });
    expect(windows.ok && windows.config.roots[0]?.path).toBe("C:\\data");
    const posixResult = await loadConfig({ file, env: {}, platform: "linux" });
    expect(!posixResult.ok && posixResult.error.message).toContain(
      "The path 'C:\\data' of root 'media' must be absolute",
    );
    writeFileSync(file, "roots:\n  - id: media\n    path: data/media\n");
    for (const platform of ["win32", "linux"] as const) {
      const result = await loadConfig({ file, env: {}, platform });
      expect(!result.ok && result.error.message).toContain("must be absolute");
    }
    writeFileSync(file, "roots:\n  - id: media\n    path: \\\\server\\share\\media\n");
    expect((await loadConfig({ file, env: {}, platform: "win32" })).ok).toBe(true);
  });
});

describe("parseCompactRoots", () => {
  it("keeps colons inside paths and defaults to writable", () => {
    const result = parseCompactRoots("a=/mnt/x:y, b=/b:ro");
    expect(result.ok && result.value).toEqual([
      { id: "a", path: "/mnt/x:y", writable: true },
      { id: "b", path: "/b", writable: false },
    ]);
  });

  it("keeps the drive colon of Windows paths and accepts UNC paths (W8)", () => {
    expect(parseCompactRoots("media=D:\\Media:ro,c=C:\\,nas=\\\\server\\share:rw:windows,x=E:\\x")).toEqual({
      ok: true,
      value: [
        { id: "media", path: "D:\\Media", writable: false },
        { id: "c", path: "C:\\", writable: true },
        { id: "nas", path: "\\\\server\\share", writable: true, windowsNames: true },
        { id: "x", path: "E:\\x", writable: true },
      ],
    });
  });

  it("rejects entries without an id", () => {
    expect(parseCompactRoots("/data/media").ok).toBe(false);
  });
});

describe("toInstanceConfig", () => {
  it("exposes only core values and converts the writeFile limit to bytes", async () => {
    const result = await loadConfig({ file: "/nonexistent/fdash.yaml", env: { FDASH_ROOTS: "m=/m" } });
    if (!result.ok) throw new Error(result.error.message);
    const instance = toInstanceConfig(result.config);
    expect(instance.jobs.maxWriteFileBytes).toBe(1024 * 1024);
    expect(Object.keys(instance).sort()).toEqual(["jobs", "plans", "plugins", "uploads"]);
  });
});
