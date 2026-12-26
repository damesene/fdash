import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { repoPath } from "./repo-path.ts";
import {
  manifestViolations,
  RUST_CRATES,
  RUST_MODULES,
  rustCodeLines,
  sourceViolations,
} from "./rust-workspace.ts";

const crates = fileURLToPath(new URL("../../../rust/crates/", import.meta.url));
const workspace = readFileSync(join(crates, "../Cargo.toml"), "utf8");
const rust = join(crates, "..");
const manifestOf = (folder: string) =>
  readFileSync(join(folder.startsWith("modules/") ? rust : crates, folder, "Cargo.toml"), "utf8");
/** The folders of the modules, as `modules/<name>`. Without a module there is no such folder. */
const modules = existsSync(join(rust, "modules"))
  ? readdirSync(join(rust, "modules")).map((name) => `modules/${name}`)
  : [];

function rustFiles(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".rs"))
    .map((entry) => join(entry.parentPath, entry.name));
}

describe("the Rust workspace", () => {
  it("has exactly the planned crates, and each manifest keeps the rules", () => {
    const folders = readdirSync(crates).sort();
    expect(folders).toEqual(RUST_CRATES.map((rule) => rule.folder).sort());
    expect(modules).toEqual(Object.keys(RUST_MODULES).map((name) => `modules/${name}`));
    const all = [...folders, ...modules];
    expect(all.flatMap((folder) => manifestViolations(folder, manifestOf(folder), workspace))).toEqual([]);
  });

  it("keeps the rules for sources", () => {
    const files = rustFiles(crates).map((file) => [repoPath(crates, file), file] as const);
    expect(files.length).toBeGreaterThanOrEqual(RUST_CRATES.length);
    const ofModules = modules.flatMap((folder) => rustFiles(join(rust, folder)));
    files.push(...ofModules.map((file) => [repoPath(rust, file), file] as const));
    expect(files.flatMap(([path, file]) => sourceViolations(path, readFileSync(file, "utf8")))).toEqual([]);
  });

  it("finds a forbidden dependency, an own version, missing lints and a wrong licence", () => {
    const manifest = manifestOf("domain")
      .replace("thiserror.workspace = true", 'fdash-os.workspace = true\nserde = "1"')
      .replace("proptest.workspace = true", "tokio.workspace = true")
      .replace("[lints]\nworkspace = true", "")
      .replace("license.workspace = true", 'license = "MIT"');
    expect(manifestViolations("domain", manifest, workspace)).toEqual([
      "domain uses fdash-os",
      "domain uses serde",
      "domain uses tokio in tests",
      "domain: serde has its own version (use workspace = true)",
      "domain: takes no workspace lints",
      "domain: expected license.workspace = true",
    ]);
    expect(manifestViolations("extra", manifest, workspace)).toHaveLength(1);
  });

  it("lets only the server depend on a module", () => {
    const uses = (folder: string, name: string) =>
      manifestOf(folder).replace("[dependencies]\n", `[dependencies]\nfdash-${name}.workspace = true\n`);
    for (const name of Object.keys(RUST_MODULES)) {
      expect(manifestViolations("server", manifestOf("server"), workspace)).toEqual([]);
      for (const folder of ["application", "adapters", "core-api", "job-runtime"]) {
        expect(manifestViolations(folder, uses(folder, name), workspace)).toEqual([
          `${folder} uses fdash-${name}`,
        ]);
      }
    }
    for (const folder of modules) {
      for (const name of ["server", "job-runtime", "wasm-host", "another-module"]) {
        expect(manifestViolations(folder, uses(folder, name), workspace)).toEqual([
          `${folder} uses fdash-${name}`,
        ]);
      }
    }
  });

  it("finds a weaker lint in the crate that repeats the table", () => {
    const weaker = manifestOf("os").replace('unwrap_used = "deny"', 'unwrap_used = "allow"');
    expect(manifestViolations("os", weaker, workspace)).toEqual([
      "os: lints.clippy differs from the workspace",
    ]);
  });

  it("finds a long file, a first line without its purpose, an em dash and the job runtime using persistence", () => {
    const head = "//! What it is for.\n";
    const line = "const A: u8 = 1;\n";
    expect(sourceViolations("domain/src/a.rs", head + line.repeat(300))).toEqual([]);
    expect(sourceViolations("domain/src/a.rs", head + line.repeat(301))).toHaveLength(1);
    expect(sourceViolations("contracts/src/generated/a.rs", line.repeat(301))).toEqual([]);
    for (const first of ["", "//!\n", "//! Counterpart of `x.ts`.\n", "//! No counterpart: a reason.\n"]) {
      expect(sourceViolations("domain/src/a.rs", first + line)).toHaveLength(1);
    }
    expect(sourceViolations("domain/tests/a.rs", "// a \u2014 b\n")).toEqual(["domain/tests/a.rs: em dash"]);
    for (const use of ["use fdash_adapters::server::Db;", "use fdash_adapters::{vfs, server};"]) {
      expect(sourceViolations("job-runtime/src/a.rs", head + use)).toHaveLength(1);
      expect(sourceViolations("server/src/a.rs", head + use)).toEqual([]);
    }
  });

  it("counts neither blank lines, comments nor test modules", () => {
    const source = [
      "//! What it is for.",
      "",
      "/* a",
      "   b */",
      "fn a() {",
      "    // c",
      "}",
      "#[cfg(test)]",
      "mod tests {",
      "    fn b() {}",
      "}",
      "fn c() {}",
    ].join("\n");
    expect(rustCodeLines(source)).toBe(3);
  });
});
