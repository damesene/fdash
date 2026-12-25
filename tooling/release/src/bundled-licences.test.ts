import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bundledLicences } from "./bundled-licences.ts";

const TMP = resolve(import.meta.dirname, "../../../.test-tmp");
let root: string;

beforeEach(async () => {
  await mkdir(TMP, { recursive: true });
  root = await mkdtemp(join(TMP, "bundled-licences-"));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function npmPackage(manifest: Record<string, string>, files: Record<string, string>): Promise<string> {
  const folder = await mkdtemp(join(root, "package-"));
  await writeFile(join(folder, "package.json"), JSON.stringify(manifest));
  for (const [name, text] of Object.entries(files)) await writeFile(join(folder, name), text);
  return folder;
}

describe("licences of the bundled packages", () => {
  it("lists every package once with its licence and texts, sorted by name", async () => {
    const zod = await npmPackage(
      { name: "zod", version: "4.0.0", license: "MIT" },
      { LICENSE: "zod text\n" },
    );
    const pack = await npmPackage(
      { name: "@b/pack", version: "1.0.0", license: "Apache-2.0" },
      {
        "LICENSE.md": "pack text",
        NOTICE: "pack notice",
        "license-checker.js": "code",
        "README.md": "readme",
      },
    );
    const text = await bundledLicences([zod, pack, zod]);
    expect(text.match(/^## .*$/gm)).toEqual(["## @b/pack - 1.0.0 (Apache-2.0)", "## zod - 4.0.0 (MIT)"]);
    expect(text).toContain("pack text\n\npack notice");
    expect(text).toContain("zod text");
    expect(text).not.toContain("readme");
  });

  it("uses the text kept in the repository for a package that ships none, for that version only", async () => {
    const manifest = { name: "abstract-logging", version: "2.0.1", license: "MIT" };
    const kept = await npmPackage(manifest, { "Readme.md": "MIT" });
    expect(await bundledLicences([kept])).toContain("Copyright (c) James Sumners");
    const newer = await npmPackage({ ...manifest, version: "2.0.2" }, {});
    await expect(bundledLicences([newer])).rejects.toThrow("abstract-logging - 2.0.2 has no licence text");
  });

  it("refuses a package without a licence text or name", async () => {
    const bare = await npmPackage({ name: "bare", version: "1.0.0", license: "MIT" }, {});
    const unnamed = await npmPackage({ name: "unnamed", version: "2.0.0" }, { LICENSE: "text" });
    await expect(bundledLicences([bare, unnamed])).rejects.toThrow(
      "bare - 1.0.0 has no licence text\nunnamed - 2.0.0 has no licence name",
    );
  });
});
