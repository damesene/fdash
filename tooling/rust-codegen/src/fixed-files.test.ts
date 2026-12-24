import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FIXED_LIST, fixedFiles } from "./fixed-files.ts";
import { REPOSITORY_ROOT } from "./sources.ts";

/** They say what the Node core answered, and no program can make them again. */
describe("the fixed files", () => {
  it.each(fixedFiles())("$path is as it was made", ({ path, sha256 }) => {
    const found = createHash("sha256")
      .update(readFileSync(join(REPOSITORY_ROOT, path)))
      .digest("hex");
    expect(found, `${path} is a fixed file: read rust/vectors/README.md before changing it`).toBe(sha256);
  });

  it("are all vectors of the domain, the name filter's list and the stored state", () => {
    const domain = readdirSync(join(REPOSITORY_ROOT, "rust/vectors/domain")).map(
      (name) => `rust/vectors/domain/${name}`,
    );
    const others = ["rust/vectors/name-filter.json", "rust/crates/adapters/tests/server/node_state.snap"];
    const listed = fixedFiles().map(({ path }) => path);
    expect(listed.sort(), FIXED_LIST).toEqual([...domain, ...others].sort());
  });
});
