import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { repoPath } from "./repo-path.ts";

const root = fileURLToPath(new URL("../../../", import.meta.url));
/** Everything that builds, tests or ships the Rust core. */
const PLACES = [
  ".github",
  "Dockerfile",
  "package.json",
  "rust/Cargo.toml",
  "rust/crates",
  "rust/modules",
  "tooling",
];
const SKIPPED = /(^|\/)(node_modules|dist|target)(\/|$)|^tooling\/architecture\//;
const COMMANDS = /(\.(toml|yml|yaml|json|mjs|js|ts|sh)|\/Dockerfile|^Dockerfile)$/;
/** Declares the feature, and checks it without building an executable. */
const DECLARED = ["rust/crates/adapters/Cargo.toml", "rust/crates/server/Cargo.toml"];
const CHECKED = "tooling/rust/check.mjs";
/** Builds the worker of the conformance suite with it, into a folder of its own. */
const BUILT_BY = "tooling/conformance/src/rust-executables.ts";

function files(place: string): string[] {
  if (SKIPPED.test(place)) return [];
  if (!statSync(join(root, place)).isDirectory()) return COMMANDS.test(place) ? [place] : [];
  return readdirSync(join(root, place)).flatMap((name) => files(repoPath(root, join(root, place, name))));
}

/**
 * The feature `disk-faults` makes a worker that hangs or sleeps when a variable says so. It is for the
 * process tests alone (docs/testing.md): nothing that ships or that other tests start may have it.
 */
function violations(path: string, text: string): string[] {
  const found: string[] = [];
  if (text.includes("--all-features")) found.push(`${path}: --all-features turns disk-faults on`);
  if (path.endsWith("Cargo.toml") && /^default\s*=.*disk-faults/m.test(text)) {
    found.push(`${path}: disk-faults is a default feature`);
  }
  if (!text.includes("disk-faults")) return found;
  if (path === CHECKED) {
    if (/"(build|run|install)"/.test(text)) found.push(`${path}: builds an executable`);
  } else if (path === BUILT_BY) {
    if (!text.includes('FAULT_TARGET_FOLDER = "rust/target/disk-faults"') || /--release/.test(text)) {
      found.push(`${path}: builds it where others find it`);
    }
  } else if (!DECLARED.includes(path)) {
    found.push(`${path}: uses disk-faults`);
  } else if (/^[^#]*features = \[[^\]]*disk-faults/m.test(text)) {
    found.push(`${path}: a dependency turns disk-faults on`);
  }
  return found;
}

describe("the feature disk-faults of the Rust worker", () => {
  it("is turned on by no manifest, build or release command", () => {
    const all = PLACES.flatMap(files);
    expect(all).toEqual(
      expect.arrayContaining([...DECLARED, CHECKED, BUILT_BY, "Dockerfile", ".github/workflows/release.yml"]),
    );
    expect(all.flatMap((path) => violations(path, readFileSync(join(root, path), "utf8")))).toEqual([]);
  });

  it("finds each way to turn it on", () => {
    const server = "rust/crates/server/Cargo.toml";
    expect(violations("Dockerfile", "RUN cargo build --release --all-features")).toHaveLength(1);
    expect(violations("Dockerfile", "RUN cargo build --features disk-faults")).toHaveLength(1);
    expect(violations(server, '[features]\ndefault = ["disk-faults"]\ndisk-faults = []')).toHaveLength(1);
    const dependency = 'fdash-adapters = { workspace = true, features = ["disk-faults"] }';
    expect(violations(server, dependency)).toHaveLength(1);
    expect(violations("rust/Cargo.toml", dependency)).toHaveLength(1);
    expect(violations(BUILT_BY, '["--features", "disk-faults"]')).toHaveLength(1);
    expect(violations(CHECKED, '["build", "--features", "disk-faults"]')).toHaveLength(1);
    expect(violations(server, '[features]\ndisk-faults = ["fdash-adapters/disk-faults"]')).toEqual([]);
  });
});
