import { matchesGlob } from "node:path";
import { pluginRuntime } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { readSources } from "./read-sources.ts";
import { textFiles } from "./text-files.ts";

/**
 * A component names the version of the plugin API in every import and export, and the host accepts only its own line
 * (ADR-0020). A source left behind compiles, merges without a conflict and fails when the plugin starts.
 */
const VERSION = pluginRuntime.PLUGIN_API_VERSION;
const NAMED = /fdash:plugin(?:\/[a-z-]+)?@(\d+\.\d+\.\d+)/g;

/** Files that may name another version, each with its reason. */
const EXCEPTIONS: Readonly<Record<string, string>> = {
  "docs/adr/*.md": "history: a decision names the version of its day",
  "docs/decisions-log.md": "history: entries are not rewritten",
  "docs/progress/*.md": "history: plans, reviews and the status",
  "spikes/**": "kept as they were tried",
};

const otherVersions = (source: string): string[] =>
  [...source.matchAll(NAMED)].map((match) => match[1] ?? "").filter((version) => version !== VERSION);

// It reads every file of the repository: over 5 s on a busy machine.
describe("the version of the plugin API", { timeout: 60_000 }, () => {
  it("is the only one that sources name", async () => {
    const files = textFiles(".").filter(
      (file) => !Object.keys(EXCEPTIONS).some((glob) => matchesGlob(file, glob)),
    );
    expect(files).toEqual(
      expect.arrayContaining([
        "packages/contracts/wit/types.wit",
        "packages/fdash-plugin-sdk/src/bindings.rs",
        "tooling/wasm-test-plugin/src/lib.rs",
      ]),
    );
    const left = (await readSources(files)).filter(({ source }) => otherVersions(source).length > 0);
    expect(left.map(({ file }) => file)).toEqual([]);
  });

  it("is what each SDK says it is made for, whatever the version of the SDK", async () => {
    const sdks = await readSources([
      "packages/plugin-sdk/src/version.ts",
      "packages/fdash-plugin-sdk/src/plugin.rs",
    ]);
    const said = sdks.map(
      ({ source }) => /^(?:export|pub) const PLUGIN_API_VERSION\b.* = "(.+)";$/m.exec(source)?.[1],
    );
    expect(said).toEqual([VERSION, VERSION]);
  });

  it("fails on another version, with and without the name of an interface", () => {
    const old = ["0", "0", "1"].join(".");
    expect(otherVersions(`import fdash:plugin/kv@${old}; package fdash:plugin@${old};`)).toEqual([old, old]);
    expect(otherVersions(`import fdash:plugin/kv@${VERSION};`)).toEqual([]);
  });
});
