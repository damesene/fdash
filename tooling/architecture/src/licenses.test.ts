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
const APACHE_LICENSE_FILES = ["packages/contracts", "packages/plugin-sdk", "templates/plugin"];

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

describe("licences (ADR-0030)", () => {
  it("every package carries the licence the ADR gives it, and Apache packages use no AGPL code", () => {
    expect(licenseViolations(manifests())).toEqual([]);
  });

  it("finds a wrong licence field and an Apache package that depends on an AGPL one", () => {
    const sdk = { dir: "packages/plugin-sdk", name: "@fdash-app/plugin-sdk", license: "Apache-2.0" };
    const violations = licenseViolations([
      { ...sdk, workspaceDeps: ["@fdash-app/domain"] },
      { dir: "packages/domain", name: "@fdash-app/domain", license: "MIT", workspaceDeps: [] },
    ]);
    expect(violations).toEqual([
      "packages/plugin-sdk: Apache package depends on @fdash-app/domain",
      "packages/domain: license MIT, not AGPL-3.0-or-later",
    ]);
  });

  it("ships the licence texts: AGPL at the root, Apache with the SDK, contracts and template", () => {
    expect(readFileSync(join(repo, "LICENSE"), "utf8")).toContain("GNU AFFERO GENERAL PUBLIC LICENSE");
    for (const dir of APACHE_LICENSE_FILES) {
      expect(readFileSync(join(repo, dir, "LICENSE"), "utf8")).toContain("Apache License");
    }
  });
});
