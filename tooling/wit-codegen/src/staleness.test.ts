import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CONTRACTS_OUT, generatePluginRuntime, SDK_OUT } from "./generate.ts";
import { normalizeGenerated, REPOSITORY_ROOT, readWitSources } from "./repository.ts";

/** Where two texts first differ, with some context; undefined when equal. */
function firstDifference(committed: string, generated: string): string | undefined {
  if (committed === generated) return undefined;
  let at = 0;
  while (committed[at] === generated[at]) at += 1;
  const around = (text: string) => text.slice(Math.max(0, at - 60), at + 60);
  return `stale at ${at}: committed ...${around(committed)}... generated ...${around(generated)}...`;
}

/**
 * The committed plugin runtime files are exactly what the WIT generates (ADR-0023). Regenerates in
 * memory with Node only (so it needs no `wasm-tools`) and compares, ignoring Biome's formatting.
 */
describe("generated plugin runtime files", () => {
  it("match packages/contracts/wit (run `pnpm gen:plugin-runtime` after changing it)", async () => {
    const files = generatePluginRuntime(await readWitSources());
    for (const file of files) {
      const committed = await readFile(join(REPOSITORY_ROOT, file.path), "utf8");
      expect(
        firstDifference(normalizeGenerated(committed), normalizeGenerated(file.content)),
        file.path,
      ).toBeUndefined();
    }
  });

  it("are the only files in the generated folders", async () => {
    const expected = generatePluginRuntime(await readWitSources()).map((file) => file.path);
    const present = (
      await Promise.all(
        [CONTRACTS_OUT, SDK_OUT].map(async (dir) =>
          (await readdir(join(REPOSITORY_ROOT, dir))).map((name) => `${dir}/${name}`),
        ),
      )
    ).flat();
    expect(present.sort()).toEqual([...expected].sort());
  });
});
