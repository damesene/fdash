import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { API_VERSION, pluginRuntime } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { parseReleaseTag, parseVersion } from "./release-tag.ts";
import {
  apiVersionIn,
  readApiVersion,
  readFingerprintRelease,
  readKeptComponents,
  readPackageVersion,
  readPluginApiVersion,
  readRepositoryFile,
  writePackageVersion,
} from "./repository.ts";

describe("release sources", () => {
  it("reads the API version the contracts declare", async () => {
    expect(await readApiVersion()).toBe(API_VERSION);
    expect(apiVersionIn('export const API_VERSION = "1.2.3";\n')).toBe("1.2.3");
  });

  it("finds the fingerprint of the version of each API", async () => {
    const version = await readPluginApiVersion();
    expect(version).toBe(pluginRuntime.PLUGIN_API_VERSION);
    const releases = [
      await readFingerprintRelease("plugin", version),
      await readFingerprintRelease("http", API_VERSION),
    ];
    for (const release of releases) if (release !== null) expect(parseReleaseTag(release)).toBeDefined();
    await expect(readFingerprintRelease("http", "0.0.1")).rejects.toThrow("0.0.1.json");
  });

  it("lists the components kept at a commit by the hash of git", async () => {
    const root = await mkdtemp(join(tmpdir(), "fdash-release-"));
    try {
      const git = (...args: string[]) => promisify(execFile)("git", args, { cwd: root });
      const file = "packages/contracts/api/plugin/0.6/0.6.0.wasm";
      await mkdir(dirname(join(root, file)), { recursive: true });
      await writeFile(join(root, file), "component");
      await writeFile(join(root, file.replace(/wasm$/, "json")), "{}");
      await git("init", "--quiet");
      await git("add", ".");
      const { stdout } = await git("write-tree");
      const hash = (await git("hash-object", file)).stdout.trim();
      expect(await readKeptComponents(stdout.trim(), root)).toEqual({ [file]: hash });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("sets the version of a package and nothing else in its file", async () => {
    const root = await mkdtemp(join(tmpdir(), "fdash-release-"));
    try {
      const text = '{\n  "name": "x",\n  "version": "0.9.0",\n  "tools": { "y": "0.9.0" }\n}\n';
      await writeFile(join(root, "package.json"), text);
      await writePackageVersion("0.10.0", "package.json", root);
      expect(await readRepositoryFile("package.json", root)).toBe(
        text.replace('"version": "0.9.0"', '"version": "0.10.0"'),
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("keeps the release version in package.json a semantic version a tag can name", async () => {
    expect(parseVersion(await readPackageVersion())).toBeDefined();
  });
});
