import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const REPO = resolve(import.meta.dirname, "../../..");
const CONFIG = "apps/desktop/electron-builder.config.cjs";
let checkout: string;

/** A checkout in which nothing was staged, whatever this one holds. */
beforeEach(() => {
  mkdirSync(join(REPO, ".test-tmp"), { recursive: true });
  checkout = mkdtempSync(join(REPO, ".test-tmp/desktop-package-"));
  mkdirSync(join(checkout, "apps/desktop"), { recursive: true });
  for (const file of ["apps/desktop/package.json", CONFIG]) {
    copyFileSync(join(REPO, file), join(checkout, file));
  }
  writeFileSync(join(checkout, "package.json"), '{ "version": "1.2.3" }');
});

afterEach(() => {
  rmSync(checkout, { recursive: true, force: true });
});

const load = () =>
  createRequire(import.meta.url)(join(checkout, CONFIG)) as {
    readonly artifactName: string;
    readonly beforePack: () => void;
    readonly electronFuses: object;
  };

describe("the packaging of the desktop app", () => {
  it("can be loaded without a staged tree, and then packages nothing", () => {
    expect(load().beforePack).toThrow("run tooling/desktop/stage-desktop.mjs first");
  });

  it("packages a staged tree and names the core's version in the files", () => {
    mkdirSync(join(checkout, "apps/desktop/stage/core"), { recursive: true });
    writeFileSync(join(checkout, "apps/desktop/stage/core/package.json"), "{}");
    const config = load();
    expect(config.beforePack).not.toThrow();
    expect(config.artifactName).toContain("-core-1.2.3-$");
  });

  it("makes an app whose executable is no Node, for it brings one of its own", () => {
    expect(load().electronFuses).toEqual({ runAsNode: false, enableNodeOptionsEnvironmentVariable: false });
  });

  it("pins the Node of .node-version for each system", () => {
    const version = readFileSync(join(REPO, ".node-version"), "utf8").trim();
    const pins = readFileSync(join(REPO, "tooling/desktop/node-files.sha256"), "utf8").trim();
    const names = pins.split("\n").map((line) => /^[0-9a-f]{64} {2}(\S+)$/.exec(line)?.[1]);
    expect(names).toEqual([`node-v${version}-linux-x64.tar.gz`, `node-v${version}-win-x64.zip`]);
  });
});
