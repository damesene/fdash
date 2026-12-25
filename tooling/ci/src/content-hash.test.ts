import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AREAS } from "./areas.ts";
import { contentHash, parseTree, type TreeFile } from "./content-hash.ts";
import { CORE_IGNORES, gatedJobs } from "./gated-jobs.ts";

const REPOSITORY = join(import.meta.dirname, "../../..");
const file = (path: string, content = "100644 blob 1"): TreeFile => ({ path, content });
const TREE = [file("package.json"), file("rust/Cargo.lock"), file("apps/web/src/main.tsx")];

/** Every set of ignored areas in use. */
const ignored = [
  ...gatedJobs.map(([id, { ignores }]) => ({ id, ignores })),
  { id: "core", ignores: CORE_IGNORES },
];

describe("the hash of a content", () => {
  it.each(ignored)("$id changes with a file or folder that nobody classified", ({ ignores }) => {
    const before = contentHash(TREE, ignores);
    for (const path of [
      "new-folder/a.ts",
      "tooling/new/src/a.ts",
      "new.config.ts",
      "packages/new/a.ts",
      "docs2/a",
    ])
      expect(contentHash([...TREE, file(path)], ignores), path).not.toBe(before);
  });

  it.each(ignored)("$id changes with what it always depends on", ({ ignores }) => {
    for (const path of [
      "rust/crates/domain/src/lib.rs",
      "rust/vectors/domain.jsonl",
      "rust/Cargo.lock",
      "packages/contracts/src/index.ts",
      "plugins/checksum/src/lib.rs",
      "plugins/rust-toolchain.toml",
      "pnpm-lock.yaml",
      ".node-version",
      ".github/workflows/ci.yml",
      ".github/actions/rust/action.yml",
      "tooling/rust/check.mjs",
      "tooling/ci/src/areas.ts",
      "LICENSE",
    ]) {
      const [before, after] = ["1", "2"].map((content) =>
        contentHash([...TREE, file(path, content)], ignores),
      );
      expect(after, path).not.toBe(before);
    }
  });

  it("changes when a file is renamed, removed or becomes executable", () => {
    const hashes = [
      TREE,
      [file("package.json"), file("rust/Cargo.toml"), file("apps/web/src/main.tsx")],
      TREE.slice(1),
      [file("package.json", "100755 blob 1"), ...TREE.slice(1)],
    ].map((tree) => contentHash(tree, []));
    expect(new Set(hashes).size).toBe(hashes.length);
  });

  it("stays when only an ignored area changes", () => {
    const changed = [...TREE, file("docs/testing.md"), file("README.md")];
    for (const { id, ignores } of ignored)
      expect(contentHash(changed, ignores), id).toBe(contentHash(TREE, ignores));
  });

  it("is refused when nothing counts", () => {
    expect(() => contentHash([], [])).toThrow("No file counts");
    expect(() => contentHash([file("docs/a.md")], ["docs"])).toThrow("No file counts");
  });
});

describe("the tree of a commit", () => {
  it("is read with names that hold spaces, tabs and line ends", () => {
    expect(parseTree("100644 blob ab\ta b.txt\x00100755 blob cd\tx\ty\nz\0")).toEqual([
      { path: "a b.txt", content: "100644 blob ab" },
      { path: "x\ty\nz", content: "100755 blob cd" },
    ]);
    expect(() => parseTree("no path\0")).toThrow("without a path");
  });
});

describe("the areas", () => {
  it("name files and folders that are there", () => {
    const places = Object.values(AREAS).flat();
    expect(places.filter((place) => !existsSync(join(REPOSITORY, place)))).toEqual([]);
  });

  it("have no file that ships or that says how something is built", () => {
    const counted = [
      "LICENSE",
      "THIRD-PARTY-NOTICES.md",
      "Dockerfile",
      "package.json",
      "turbo.json",
      "tsconfig.json",
    ];
    const places: readonly string[] = Object.values(AREAS).flat();
    expect(counted.filter((path) => places.includes(path))).toEqual([]);
  });
});
