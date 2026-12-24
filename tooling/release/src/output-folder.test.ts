import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { emptyOutputFolder } from "./output-folder.ts";

const TMP = resolve(import.meta.dirname, "../../../.test-tmp");
let base: string;
let repo: string;

beforeEach(async () => {
  await mkdir(TMP, { recursive: true });
  base = await mkdtemp(join(TMP, "output-folder-"));
  repo = join(base, "repo");
  await mkdir(join(repo, "apps", "desktop"), { recursive: true });
});

afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

/** A folder with one file, whose content proves whether it was touched. */
async function folderWithFile(folder: string): Promise<string> {
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "mine.txt"), "mine");
  return folder;
}

const kept = (folder: string) => readFile(join(folder, "mine.txt"), "utf8");

describe("emptyOutputFolder", () => {
  it("empties the staging folder of the repository", async () => {
    const stage = await folderWithFile(join(repo, "apps/desktop/stage"));
    expect(await emptyOutputFolder(stage, repo)).toBe(stage);
    expect(await readdir(stage)).toEqual([]);
  });

  it("creates a missing folder", async () => {
    const stage = join(repo, "apps/desktop/stage/core");
    await emptyOutputFolder(stage, repo);
    expect(await readdir(stage)).toEqual([]);
  });

  it.each([".", "apps", "apps/desktop", "packages/contracts", "apps/desktop/stage-old"])(
    "refuses %s of the repository and leaves it alone",
    async (path) => {
      const folder = await folderWithFile(join(repo, path));
      await expect(emptyOutputFolder(folder, repo)).rejects.toThrow("is not an output folder");
      expect(await kept(folder)).toBe("mine");
    },
  );

  it("refuses a folder outside the repository that holds files", async () => {
    const outside = await folderWithFile(join(base, "home"));
    await expect(emptyOutputFolder(outside, repo)).rejects.toThrow("outside the repository and not empty");
    await expect(emptyOutputFolder(join(repo, "../home"), repo)).rejects.toThrow("outside the repository");
    await expect(emptyOutputFolder(base, repo)).rejects.toThrow("outside the repository");
    expect(await kept(outside)).toBe("mine");
  });

  it("accepts an empty or missing folder outside the repository (the image build's /runtime)", async () => {
    await mkdir(join(base, "runtime"));
    await emptyOutputFolder(join(base, "runtime"), repo);
    await emptyOutputFolder(join(base, "new"), repo);
    expect((await readdir(base)).sort()).toEqual(["new", "repo", "runtime"]);
  });

  it("refuses an output folder that a link leads elsewhere", async () => {
    const home = await folderWithFile(join(base, "home"));
    // A junction on Windows, which needs no privilege.
    await symlink(home, join(repo, "apps/desktop/stage"), "junction");
    await expect(emptyOutputFolder(join(repo, "apps/desktop/stage"), repo)).rejects.toThrow("leads to");
    expect(await kept(home)).toBe("mine");
  });
});
