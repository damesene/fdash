import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { MODULE_REGISTRY } from "@fdash-app/web-core";
import { describe, expect, it } from "vitest";
import {
  isModuleFile,
  type ModuleNames,
  moduleFolders,
  moduleLeakViolations,
  moduleOnlyNamespaces,
  titleKeyNamespaces,
} from "./module-leaks.ts";
import { readSources } from "./read-sources.ts";
import { repoPath } from "./repo-path.ts";

/** Feature modules are named only in their own folders (AGENTS.md "Features are modules"). */

const repo = fileURLToPath(new URL("../../../", import.meta.url));

function walk(dir: string): string[] {
  return readdirSync(join(repo, dir)).flatMap((name) => {
    if (name === "node_modules" || name === "dist") return [];
    const path = join(dir, name);
    if (statSync(join(repo, path)).isDirectory()) return walk(path);
    return /\.(?:tsx?|mjs)$/.test(name) ? [repoPath(repo, join(repo, path))] : [];
  });
}

const read = (file: string) => readFileSync(join(repo, file), "utf8");

const packages = readdirSync(join(repo, "packages")).map((name) => `packages/${name}/src`);
const apps = readdirSync(join(repo, "apps")).map((name) => `apps/${name}/src`);
/** Every source and test file of the packages, the apps and the e2e specs. */
const files = [...packages, ...apps, "e2e"].flatMap(walk);

const webCoreFolders = moduleFolders(read("packages/web-core/src/modules/registry.ts"));
const webFolders = moduleFolders(read("apps/web/src/modules/registry.ts"));
const folders = [...new Set([...webCoreFolders, ...webFolders])];

/** The modules' command ids, as their web-core halves build them (without services, to list). */
const commandIds = Object.values(MODULE_REGISTRY).flatMap((entry) => [
  ...(entry.module.commands?.(undefined as never) ?? []).map((command) => command.id),
  ...(entry.module.jobActions ?? []).map((action) => action.commandId),
]);

/** The namespaces of the core's commands, from the title keys of its non-module, non-test sources. */
const coreFiles = files
  .filter((file) => /^(?:packages\/web-core|apps\/web)\/src\//.test(file))
  .filter((file) => !isModuleFile(file, folders) && !/\.test\.tsx?$/.test(file));
const coreNamespaces = new Set(
  (await readSources(coreFiles)).flatMap(({ source }) => titleKeyNamespaces(source)),
);

const names: ModuleNames = {
  folders,
  commandIds,
  namespaces: moduleOnlyNamespaces(commandIds, coreNamespaces),
};

describe("feature modules", () => {
  it("are the same in both registries, each with its folders", () => {
    expect(webCoreFolders.length).toBeGreaterThan(0);
    expect([...webFolders].sort()).toEqual([...webCoreFolders].sort());
    expect(Object.keys(MODULE_REGISTRY).sort()).toEqual([...webCoreFolders].sort());
    for (const name of folders) {
      expect(files.some((file) => file.startsWith(`packages/web-core/src/modules/${name}/`))).toBe(true);
    }
  });

  it("have command ids, each in a namespace of its own or in one the core has too", () => {
    // Named generically: removing any module (`pnpm check:module-removal`) keeps this test valid.
    expect(coreNamespaces.has("tab")).toBe(true);
    for (const id of commandIds) {
      const namespace = id.split(".", 1)[0] ?? "";
      expect(names.namespaces.includes(namespace) !== coreNamespaces.has(namespace), id).toBe(true);
    }
  });

  it("are named by no file outside their folders, specs and page objects", async () => {
    expect(
      (await readSources(files)).flatMap(({ file, source }) => moduleLeakViolations(file, source, names)),
    ).toEqual([]);
  });

  it("fails on a module's command id or namespace named in a core file or test", () => {
    const sample: ModuleNames = {
      folders: ["tab-sets"],
      commandIds: ["tabSet.save"],
      namespaces: ["tabSet"],
    };
    const source = [
      'const a = "tab.new";',
      'const undo = { label: "Undo", commandId: "tabSet.save" };',
      "expect(group(`tabSet.other`)).toBe('tabs');",
      "const title = 'commands.tabSet.save';",
    ].join("\n");
    expect(moduleLeakViolations("packages/web-core/src/status/status.test.ts", source, sample)).toEqual([
      'packages/web-core/src/status/status.test.ts:2: names the module command "tabSet.save" outside its module',
      'packages/web-core/src/status/status.test.ts:3: names the module namespace of "tabSet.other" outside its module',
    ]);
    for (const own of [
      "packages/web-core/src/modules/tab-sets/tab-set-commands.ts",
      "apps/web/src/modules/tab-sets/tab-sets-runtime.ts",
      "e2e/desktop-tab-sets.spec.ts",
      "e2e/pages/tab-sets-menu.ts",
    ]) {
      expect(moduleLeakViolations(own, source, sample)).toEqual([]);
    }
  });
});
