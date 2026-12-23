import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { danglingLinks, removeDanglingLinks } from "./dangling-links.ts";

const TMP = resolve(import.meta.dirname, "../../../.test-tmp");
const folders: string[] = [];

/** A staged tree like pnpm's: a package, a working link to it, a dangling one and a link cycle. */
async function tree(): Promise<string> {
  await mkdir(TMP, { recursive: true });
  const root = await mkdtemp(join(TMP, "dangling-links-"));
  folders.push(root);
  const hoisted = join(root, "node_modules", ".pnpm", "node_modules", "@fdash-app");
  await mkdir(join(root, "packages", "domain"), { recursive: true });
  await writeFile(join(root, "packages", "domain", "package.json"), "{}");
  await mkdir(hoisted, { recursive: true });
  // Relative like pnpm's, "junction" so Windows makes a junction (ignored elsewhere).
  await symlink(join("..", "..", "..", "..", "packages", "domain"), join(hoisted, "domain"), "junction");
  await symlink(
    join("..", "..", "..", "..", "tooling", "architecture"),
    join(hoisted, "architecture"),
    "junction",
  );
  await symlink(join("..", "..", ".."), join(hoisted, "cycle"), "junction");
  return root;
}

afterEach(async () => {
  for (const folder of folders.splice(0)) await rm(folder, { recursive: true, force: true });
});

describe("dangling links of a staged tree", () => {
  it("finds the links that point nowhere, without following links", async () => {
    const root = await tree();
    expect(await danglingLinks(root)).toEqual([
      join(root, "node_modules", ".pnpm", "node_modules", "@fdash-app", "architecture"),
    ]);
  });

  it("removes only the dangling links, keeping working links and their targets", async () => {
    const root = await tree();
    const hoisted = join(root, "node_modules", ".pnpm", "node_modules", "@fdash-app");
    expect(await removeDanglingLinks(root)).toHaveLength(1);
    expect(await danglingLinks(root)).toEqual([]);
    expect((await readdir(hoisted)).sort()).toEqual(["cycle", "domain"]);
    expect(await readdir(join(hoisted, "domain"))).toEqual(["package.json"]);
  });
});
