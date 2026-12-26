import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Licences (ADR-0030): the application is AGPL-3.0-or-later; the contracts, the plugin SDK and the
 * plugin template are Apache-2.0 so plugins may use any licence. An Apache package must not depend
 * on an AGPL workspace package, or a plugin would pull AGPL code in through the SDK.
 */
const repo = fileURLToPath(new URL("../../../", import.meta.url));
const APACHE = new Set(["packages/contracts", "packages/plugin-sdk", "templates/plugin"]);
const APACHE_LICENSE_FILES = [...APACHE, "packages/fdash-plugin-sdk"];

interface Manifest {
  readonly dir: string;
  readonly name: string;
  readonly license: string | undefined;
  readonly workspaceDeps: readonly string[];
}

function manifests(): Manifest[] {
  const dirs = [
    "",
    ...["apps", "packages", "plugins", "tooling", "spikes", "templates"].flatMap((group) =>
      readdirSync(join(repo, group)).map((name) => `${group}/${name}`),
    ),
  ];
  return dirs
    .filter((dir) => existsSync(join(repo, dir, "package.json")))
    .map((dir) => {
      const json = JSON.parse(readFileSync(join(repo, dir, "package.json"), "utf8")) as {
        name: string;
        license?: string;
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      // Development dependencies count too: a plugin bundles what it builds against.
      const deps = Object.entries({ ...json.dependencies, ...json.devDependencies });
      return {
        dir,
        name: json.name,
        license: json.license,
        workspaceDeps: deps.filter(([, version]) => version.startsWith("workspace:")).map(([name]) => name),
      };
    });
}

/** What breaks ADR-0030 in `all`: a wrong licence field, or an Apache package using AGPL code. */
function licenseViolations(all: readonly Manifest[]): string[] {
  const byName = new Map(all.map((manifest) => [manifest.name, manifest]));
  return all.flatMap((manifest) => {
    const expected = APACHE.has(manifest.dir) ? "Apache-2.0" : "AGPL-3.0-or-later";
    const wrong =
      manifest.license === expected
        ? []
        : [`${manifest.dir || "."}: license ${manifest.license}, not ${expected}`];
    const leaks =
      expected === "Apache-2.0"
        ? manifest.workspaceDeps
            .filter((dep) => byName.get(dep)?.license !== "Apache-2.0")
            .map((dep) => `${manifest.dir}: Apache package depends on ${dep}`)
        : [];
    return [...wrong, ...leaks];
  });
}

/**
 * What breaks ADR-0030 in the manifest of the SDK in Rust, whose shared versions stand in `workspace`: another licence, or
 * a dependency by path, for what this repository holds besides is AGPL.
 */
function crateViolations(manifest: string, workspace: string): string[] {
  const wrong = /^license = "Apache-2\.0"$/m.test(manifest) ? [] : ["license is not Apache-2.0"];
  const sections = manifest.split(/^(?=\[)/m).filter((section) => /^\[[^\]]*dependencies/.test(section));
  const lines = sections.flatMap((section) => section.split("\n").slice(1));
  const local = lines.flatMap((line) => {
    const name = /^([\w-]+)/.exec(line)?.[1];
    if (name === undefined) return [];
    const shared = workspace.split("\n").find((candidate) => candidate.startsWith(`${name} =`));
    const given = line.includes("workspace = true") ? `${line} ${shared ?? ""}` : line;
    return /\bpath\s*=/.test(given) ? [`${name} is a crate of the repository`] : [];
  });
  return [...wrong, ...local];
}

/** Our own crates in `rust/` that are AGPL and that `deny.toml` does not name: the licence check of CI would refuse them. */
function unnamedCrates(crates: readonly string[], deny: string): string[] {
  return crates.filter((name) => !deny.includes(`{ crate = "${name}", allow = ["AGPL-3.0-or-later"] }`));
}

function ownAgplCrates(): string[] {
  return ["crates", "modules"].flatMap((group) =>
    readdirSync(join(repo, "rust", group)).flatMap((folder) => {
      const file = join(repo, "rust", group, folder, "Cargo.toml");
      const manifest = existsSync(file) ? readFileSync(file, "utf8") : "";
      const name = /^name = "([^"]+)"$/m.exec(manifest)?.[1];
      return name === undefined || /^license = "Apache-2\.0"$/m.test(manifest) ? [] : [name];
    }),
  );
}

describe("licences (ADR-0030)", () => {
  it("the licence check of the crates knows every crate of the core", () => {
    const deny = readFileSync(join(repo, "rust/deny.toml"), "utf8");
    const own = ownAgplCrates();
    expect(own).toContain("fdash-server");
    expect(unnamedCrates(own, deny)).toEqual([]);
    expect(unnamedCrates(["fdash-forgotten"], deny)).toEqual(["fdash-forgotten"]);
  });

  it("every package carries the licence the ADR gives it, and Apache packages use no AGPL code", () => {
    expect(licenseViolations(manifests())).toEqual([]);
  });

  it("finds a wrong licence field and an Apache package that depends on an AGPL one", () => {
    const sdk = { dir: "packages/plugin-sdk", name: "@fdash-app/plugin-sdk", license: "Apache-2.0" };
    const violations = licenseViolations([
      { ...sdk, workspaceDeps: ["@fdash-app/web-core"] },
      { dir: "packages/web-core", name: "@fdash-app/web-core", license: "MIT", workspaceDeps: [] },
    ]);
    expect(violations).toEqual([
      "packages/plugin-sdk: Apache package depends on @fdash-app/web-core",
      "packages/web-core: license MIT, not AGPL-3.0-or-later",
    ]);
  });

  it("gives the plugin SDK in Rust the same licence, and no AGPL crate of the repository", () => {
    const manifest = (path: string) => readFileSync(join(repo, path, "Cargo.toml"), "utf8");
    expect(crateViolations(manifest("packages/fdash-plugin-sdk"), manifest("plugins"))).toEqual([]);
    const workspace = 'png = "1"\nfdash-zip-format = { path = "archive-zip/format" }\n';
    const wrong =
      'license = "AGPL-3.0-or-later"\n[dependencies]\npng.workspace = true\nfdash-zip-format = { workspace = true }\n' +
      'fdash-domain = { path = "../../rust/crates/domain" }\n[lints]\nworkspace = true\n';
    expect(crateViolations(wrong, workspace)).toEqual([
      "license is not Apache-2.0",
      "fdash-zip-format is a crate of the repository",
      "fdash-domain is a crate of the repository",
    ]);
  });

  it("ships the licence texts: AGPL at the root, Apache with the SDK, contracts and template", () => {
    expect(readFileSync(join(repo, "LICENSE"), "utf8")).toContain("GNU AFFERO GENERAL PUBLIC LICENSE");
    for (const dir of APACHE_LICENSE_FILES) {
      expect(readFileSync(join(repo, dir, "LICENSE"), "utf8")).toContain("Apache License");
    }
  });
});
