import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { useTestedCore } from "../harness/core.ts";

describe("the configuration file", () => {
  const core = useTestedCore();

  it("is fdash.toml: an fdash.yaml without it is only named in a warning, and stays as it is", async () => {
    const old = join(core().config, "fdash.yaml");
    const content = "uploads:\n  maxFileMegabytes: many\n";
    const warnings = () =>
      core()
        .log()
        .split("\n")
        .filter((line) => line.includes("fdash.yaml"))
        .map((line) => JSON.parse(line) as { level: unknown; msg: string });
    expect(warnings()).toEqual([]);

    await writeFile(old, content);
    await core().kill();
    await core().startAgain();
    // An invalid value in it stops nothing, so nobody reads it.
    await expect.poll(warnings).toHaveLength(1);
    expect(warnings()[0]?.msg).toMatch(/fdash\.yaml is not read any more.*fdash\.toml/);
    expect(await readFile(old, "utf8")).toBe(content);

    await writeFile(join(core().config, "fdash.toml"), "[uploads]\nmaxFileMegabytes = 1\n");
    await core().kill();
    await core().startAgain();
    expect(warnings()).toHaveLength(1);
  });
});
