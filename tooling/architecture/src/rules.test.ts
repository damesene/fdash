import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { cruise, type ICruiseResult } from "dependency-cruiser";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { repoPath } from "./repo-path.ts";
import {
  BUILT_IN_MODULES,
  buildForbiddenRules,
  ENTRY_ONLY,
  entryOnlyRuleName,
  NO_NODE_BUILTINS,
  NO_THIRD_PARTY,
  PACKAGE_KEYS,
  PACKAGE_RULES,
  type PackageKey,
  PLUGIN_FORBIDDEN_BUILTINS,
  RESOLVE_OPTIONS,
  workspaceRuleName,
} from "./rules.ts";

/**
 * Proves that every dependency rule fails on a violation. A throwaway repository is generated with
 * one violating file per forbidden category, plus allowed imports as a positive control, and the
 * real rule set is run against it.
 */

interface Case {
  readonly file: string;
  readonly content: string;
  /**
   * Rule that must report this file, `undefined` for a file that must stay clean, or `null` for a
   * helper file that is not asserted (the second half of a cycle is reported on the first file).
   */
  readonly rule: string | undefined | null;
}

const dirOf = (key: PackageKey): string => (key === "plugins" ? "plugins/alpha" : PACKAGE_RULES[key].dir);

function importFrom(fromFile: string, targetFile: string): string {
  const specifier = repoPath(dirname(fromFile), targetFile);
  return `import { marker } from "${specifier.startsWith(".") ? specifier : `./${specifier}`}";\nexport const used = marker;\n`;
}

/** The entry point `from` imports `target` through: its index, or the one `ENTRY_ONLY` allows. */
function entryOf(from: PackageKey, target: PackageKey): string {
  return ENTRY_ONLY.find((rule) => rule.to === target && rule.from.includes(from))?.entry ?? "src/index.ts";
}

function buildCases(): Case[] {
  const cases: Case[] = [];
  for (const from of PACKAGE_KEYS) {
    for (const target of PACKAGE_KEYS) {
      if (target === from) continue;
      const file = `${dirOf(from)}/src/workspace/to-${target}.ts`;
      const allowed = PACKAGE_RULES[from].allowed.includes(target);
      cases.push({
        file,
        content: importFrom(file, `${dirOf(target)}/${entryOf(from, target)}`),
        rule: allowed ? undefined : workspaceRuleName(from),
      });
    }
  }
  for (const key of NO_NODE_BUILTINS) {
    cases.push({
      file: `${dirOf(key)}/src/builtin.ts`,
      content: `import { readFileSync } from "node:fs";\nexport const used = readFileSync;\n`,
      rule: "no-node-builtins",
    });
  }
  for (const { from, to, entry } of ENTRY_ONLY) {
    for (const key of from) {
      const file = `${dirOf(key)}/src/entry/whole-${to}.ts`;
      cases.push({
        file,
        content: importFrom(file, `${dirOf(to)}/src/index.ts`),
        rule: entryOnlyRuleName(to),
      });
      const allowedFile = `${dirOf(key)}/src/entry/narrow-${to}.ts`;
      cases.push({
        file: allowedFile,
        content: importFrom(allowedFile, `${dirOf(to)}/${entry}`),
        rule: undefined,
      });
    }
  }
  for (const key of NO_THIRD_PARTY) {
    cases.push(
      {
        file: `${dirOf(key)}/src/library.ts`,
        content: `import pad from "left-pad";\nexport const used = pad;\n`,
        rule: "no-third-party-in-core",
      },
      {
        file: `${dirOf(key)}/src/library.test.ts`,
        content: `import pad from "left-pad";\nexport const used = pad;\n`,
        rule: undefined,
      },
    );
  }
  cases.push(
    {
      file: "packages/contracts/src/library.ts",
      content: `import pad from "left-pad";\nexport const used = pad;\n`,
      rule: "contracts-only-zod",
    },
    {
      file: "packages/contracts/src/schema.ts",
      content: `import { z } from "zod";\nexport const used = z;\n`,
      rule: undefined,
    },
    {
      file: "packages/core-api/src/library.ts",
      content: `import pad from "left-pad";\nexport const used = pad;\n`,
      rule: "core-api-only-zod",
    },
    {
      file: "packages/core-api/src/schema.ts",
      content: `import type { z } from "zod";\nexport type Used = z.ZodType;\n`,
      rule: undefined,
    },
    {
      file: "packages/core-api/src/digest.ts",
      content: `import { createHash } from "node:crypto";\nexport const used = createHash;\n`,
      rule: undefined,
    },
    {
      file: "packages/web-core/src/react.ts",
      content: `import React from "react";\nexport const used = React;\n`,
      rule: "web-core-no-react",
    },
    {
      file: "packages/ui-kit/src/react.ts",
      content: `import React from "react";\nexport const used = React;\n`,
      rule: undefined,
    },
    {
      file: "apps/web/src/radix-menu.tsx",
      content: `import * as Popover from "@radix-ui/react-popover";\nexport const used = Popover;\n`,
      rule: "radix-only-in-ui-kit",
    },
    {
      file: "packages/web-core/src/radix.ts",
      content: `import * as Popover from "@radix-ui/react-popover";\nexport const used = Popover;\n`,
      rule: "radix-only-in-ui-kit",
    },
    {
      file: "packages/ui-kit/src/radix-menu.tsx",
      content: `import * as Popover from "@radix-ui/react-popover";\nexport const used = Popover;\n`,
      rule: undefined,
    },
    {
      file: "plugins/alpha/src/other-plugin.ts",
      content: importFrom("plugins/alpha/src/other-plugin.ts", "plugins/beta/src/index.ts"),
      rule: "plugins-isolated",
    },
    {
      file: "plugins/alpha/src/crypto.ts",
      content: `import { createHash } from "node:crypto";\nexport const used = createHash;\n`,
      rule: undefined,
    },
    {
      file: "apps/server/src/deep.ts",
      content: importFrom("apps/server/src/deep.ts", "packages/domain/src/internal.ts"),
      rule: "no-deep-imports",
    },
    {
      file: "apps/server/src/testing-entry.ts",
      content: importFrom("apps/server/src/testing-entry.ts", "packages/application/src/testing/index.ts"),
      rule: undefined,
    },
    {
      file: "apps/web/src/test-support/web-testing-entry.ts",
      content: importFrom(
        "apps/web/src/test-support/web-testing-entry.ts",
        "packages/web-core/src/testing/index.ts",
      ),
      rule: undefined,
    },
    {
      file: "apps/web/src/theme-entry.ts",
      content: `import "../../../packages/ui-kit/src/theme.css";\nexport const used = 1;\n`,
      rule: undefined,
    },
    {
      file: "apps/worker/src/persist.ts",
      content: importFrom("apps/worker/src/persist.ts", "packages/adapters-node/src/server.ts"),
      rule: "single-writer",
    },
    {
      file: "packages/job-runtime/src/persist.ts",
      content: importFrom("packages/job-runtime/src/persist.ts", "packages/adapters-node/src/server.ts"),
      rule: "single-writer",
    },
    {
      file: "packages/job-runtime/src/sqlite.ts",
      content: `import { DatabaseSync } from "node:sqlite";\nexport const used = DatabaseSync;\n`,
      rule: "single-writer-sqlite",
    },
    {
      file: "packages/adapters-node/src/native.ts",
      content: `import { dlopen } from "node:ffi";\nexport const used = dlopen;\n`,
      rule: "ffi-only-in-test-fixtures",
    },
    {
      file: "packages/adapters-node/test-fixtures/native.mjs",
      content: `import { dlopen } from "node:ffi";\nexport const used = dlopen;\n`,
      rule: undefined,
    },
    {
      file: "packages/adapters-node/src/sqlite.ts",
      content: `import { DatabaseSync } from "node:sqlite";\nexport const used = DatabaseSync;\n`,
      rule: undefined,
    },
    {
      file: "apps/desktop/src/main/core.ts",
      content: importFrom("apps/desktop/src/main/core.ts", "apps/server/src/core-host.ts"),
      rule: "desktop-main-no-core",
    },
    {
      file: "apps/desktop/src/shared/window.ts",
      content: importFrom("apps/desktop/src/shared/window.ts", "apps/desktop/src/core/host.ts"),
      rule: "desktop-main-no-core",
    },
    {
      file: "apps/desktop/src/core/host.ts",
      content: importFrom("apps/desktop/src/core/host.ts", "apps/server/src/core-host.ts"),
      rule: undefined,
    },
    {
      file: "apps/server/src/persist.ts",
      content: importFrom("apps/server/src/persist.ts", "packages/adapters-node/src/server.ts"),
      rule: undefined,
    },
    {
      file: "packages/domain/src/cycle-a.ts",
      content: `import { b } from "./cycle-b.ts";\nexport const a = () => b;\n`,
      rule: "no-circular",
    },
    {
      file: "packages/domain/src/cycle-b.ts",
      content: `import { a } from "./cycle-a.ts";\nexport const b = () => a;\n`,
      rule: null,
    },
    // Features are modules (AGENTS.md): reached only through their index.ts.
    {
      file: "apps/web/src/ui/deep-module.ts",
      content: importFrom("apps/web/src/ui/deep-module.ts", "apps/web/src/modules/alpha/inner.ts"),
      rule: "module-entry-only",
    },
    {
      file: "packages/web-core/src/keymap/deep-module.ts",
      content: importFrom(
        "packages/web-core/src/keymap/deep-module.ts",
        "packages/web-core/src/modules/alpha/inner.ts",
      ),
      rule: "module-entry-only",
    },
    {
      file: "packages/contracts/src/http/deep-module.ts",
      content: importFrom(
        "packages/contracts/src/http/deep-module.ts",
        "packages/contracts/src/modules/alpha/inner.ts",
      ),
      rule: "module-entry-only",
    },
    {
      file: "apps/web/src/modules/registry.ts",
      content: importFrom("apps/web/src/modules/registry.ts", "apps/web/src/modules/alpha/index.ts"),
      rule: undefined,
    },
    {
      file: "apps/web/src/modules/alpha/inner-user.ts",
      content: importFrom("apps/web/src/modules/alpha/inner-user.ts", "apps/web/src/modules/alpha/inner.ts"),
      rule: undefined,
    },
    {
      file: "apps/web/src/modules/beta/reach.ts",
      content: importFrom("apps/web/src/modules/beta/reach.ts", "apps/web/src/modules/alpha/inner.ts"),
      rule: "modules-isolated",
    },
    {
      file: "packages/domain/src/unresolvable.ts",
      content: `import { gone } from "./missing.ts";\nexport const used = gone;\n`,
      rule: "not-to-unresolvable",
    },
  );
  for (const builtin of PLUGIN_FORBIDDEN_BUILTINS) {
    cases.push({
      file: `packages/core-api/src/io/${builtin.replace("/", "-")}.ts`,
      content: `import * as io from "node:${builtin}";\nexport const used = io;\n`,
      rule: "core-api-no-io-builtins",
    });
  }
  for (const key of ["plugins", "plugin-template"] as const) {
    for (const builtin of PLUGIN_FORBIDDEN_BUILTINS) {
      cases.push({
        file: `${dirOf(key)}/src/io/${builtin.replace("/", "-")}.ts`,
        content: `import * as io from "node:${builtin}";\nexport const used = io;\n`,
        rule: "plugins-no-io-builtins",
      });
    }
  }
  // A plugin's Vite config is build tooling: it may read files (positive control).
  cases.push({
    file: `${dirOf("plugins")}/vite.config.ts`,
    content: `import { readFile } from "node:fs/promises";\nexport const used = readFile;\n`,
    rule: undefined,
  });
  return cases;
}

function write(root: string, file: string, content: string): void {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), content);
}

function scaffold(root: string, cases: readonly Case[]): void {
  for (const key of PACKAGE_KEYS) {
    write(root, `${dirOf(key)}/src/index.ts`, "export const marker = 1;\n");
  }
  write(root, "plugins/beta/src/index.ts", "export const marker = 1;\n");
  write(root, "packages/domain/src/internal.ts", "export const marker = 1;\n");
  write(root, "packages/adapters-node/src/server.ts", "export const marker = 1;\n");
  for (const { to, entry } of ENTRY_ONLY) write(root, `${dirOf(to)}/${entry}`, "export const marker = 1;\n");
  write(root, "packages/application/src/testing/index.ts", "export const marker = 1;\n");
  write(root, "packages/web-core/src/testing/index.ts", "export const marker = 1;\n");
  write(root, "packages/ui-kit/src/theme.css", '@import "tailwindcss";\n');
  for (const dir of ["apps/web", "packages/web-core", "packages/contracts"]) {
    write(root, `${dir}/src/modules/alpha/index.ts`, "export const marker = 1;\n");
    write(root, `${dir}/src/modules/alpha/inner.ts`, "export const marker = 1;\n");
  }
  for (const name of ["left-pad", "zod", "react", "@radix-ui/react-popover"]) {
    write(
      root,
      `node_modules/${name}/package.json`,
      JSON.stringify({ name, version: "1.0.0", main: "index.js" }),
    );
    write(root, `node_modules/${name}/index.js`, "module.exports = {};\n");
  }
  for (const item of cases) {
    write(root, item.file, item.content);
  }
}

describe("dependency rules (brief 4.1)", () => {
  const cases = buildCases();
  let root: string;
  let violations: ICruiseResult["summary"]["violations"];

  beforeAll(async () => {
    // On disk, not in /tmp (which may be memory-backed).
    const base = fileURLToPath(new URL("../../../.test-tmp/", import.meta.url));
    mkdirSync(base, { recursive: true });
    root = mkdtempSync(join(base, "architecture-"));
    scaffold(root, cases);
    const result = await cruise(
      ["apps", "packages", "plugins", "templates"],
      {
        baseDir: root,
        validate: true,
        ruleSet: { forbidden: buildForbiddenRules() },
        tsPreCompilationDeps: true,
        doNotFollow: { path: "node_modules" },
        // Its types ask for `override` too, which would replace Node's list instead of adding to it.
        builtInModules: BUILT_IN_MODULES as { add: string[]; override: string[] },
      },
      RESOLVE_OPTIONS,
    );
    if (typeof result.output === "string") throw new Error("Expected a structured cruise result");
    violations = result.output.summary.violations;
  }, 120_000);

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  const rulesFor = (file: string): string[] =>
    violations.filter((violation) => violation.from === file).map((violation) => violation.rule.name);

  it("covers every forbidden workspace import of every package", () => {
    const expected = PACKAGE_KEYS.flatMap((from) =>
      PACKAGE_KEYS.filter((to) => to !== from && !PACKAGE_RULES[from].allowed.includes(to)),
    );
    expect(cases.filter((item) => item.rule?.startsWith("workspace-imports-")).length).toBe(expected.length);
  });

  it.each(cases.flatMap((item) => (typeof item.rule === "string" ? [[item.file, item.rule] as const] : [])))(
    "%s is reported by %s",
    (file, rule) => {
      expect(rulesFor(file)).toContain(rule);
    },
  );

  it.each(cases.filter((item) => item.rule === undefined).map((item) => [item.file] as const))(
    "%s (allowed) is not reported",
    (file) => {
      expect(rulesFor(file)).toEqual([]);
    },
  );
});
