import { execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, symlink, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const template = join(repo, "templates/plugin");

/** The template's package script in a copy of the template, with the SDK's sources. */
describe("the template's package script", () => {
  let folder: string;
  let sdk: string;
  let manifest: Record<string, unknown>;

  beforeEach(async () => {
    await mkdir(join(repo, ".test-tmp"), { recursive: true });
    folder = await mkdtemp(join(repo, ".test-tmp/package-plugin-"));
    await cp(join(template, "scripts"), join(folder, "scripts"), { recursive: true });
    sdk = join(folder, "node_modules/@fdash-app/plugin-sdk");
    await mkdir(join(sdk, ".."), { recursive: true });
    await symlink(join(repo, "packages/plugin-sdk"), sdk, "junction");
    const read = await readFile(join(template, "manifest.json"), "utf8");
    const { entry: _, contributes: __, ...rest } = JSON.parse(read) as Record<string, unknown>;
    manifest = rest;
  });

  afterEach(async () => {
    // Before the folder, so that nothing can follow it into the sources.
    await unlink(sdk);
    await rm(folder, { recursive: true });
  });

  async function pack(content: object) {
    await writeFile(join(folder, "manifest.json"), JSON.stringify(content));
    const args = ["--conditions=@fdash-app/source", "scripts/package-plugin.mjs"];
    const { code, stderr } = await new Promise<{ code: unknown; stderr: string }>((resolve) => {
      execFile(process.execPath, args, { cwd: folder }, (error, _stdout, stderr) =>
        resolve({ code: error?.code ?? 0, stderr }),
      );
    });
    const packages = (await readdir(folder)).filter((name) => name.endsWith(".fdplug"));
    return { code, stderr, packages };
  }

  it("packs a plugin whose manifest is right", async () => {
    const packed = await pack(manifest);
    expect(packed).toMatchObject({ code: 0, packages: [`${manifest.id}-${manifest.version}.fdplug`] });
  });

  it("refuses a manifest as fdash does, with the same words", async () => {
    const { api: _, ...rest } = manifest;
    for (const [content, problem] of [
      [rest, "api: "],
      [{ ...manifest, contributes: { viewers: 1 } }, "contributes.viewers: "],
    ] as const) {
      const { code, stderr, packages } = await pack(content);
      expect(stderr).toContain(`The manifest is not valid:\n${problem}`);
      expect(stderr).not.toContain("TypeError");
      expect({ code, packages }).toEqual({ code: 1, packages: [] });
    }
  });

  it("refuses a range that does not begin at the API version of the SDK or names a pre-release", async () => {
    for (const [api, problem] of [
      ["^0.5.0", "leaves out"],
      ["^0.6.0-rc.1", "names the pre-release"],
    ] as const) {
      const { code, stderr, packages } = await pack({ ...manifest, api });
      expect(stderr).toContain(`The manifest does not fit this SDK:\napi: the range '${api}' ${problem}`);
      expect({ code, packages }).toEqual({ code: 1, packages: [] });
    }
  });
});
