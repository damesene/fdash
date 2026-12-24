import type { IForbiddenRuleType } from "dependency-cruiser";

/**
 * Dependency rules of brief section 4.1, generated from one table so the checker configuration and
 * the tests that prove each rule fails can never drift apart.
 */

export const PACKAGE_KEYS = [
  "domain",
  "application",
  "contracts",
  "core-api",
  "adapters-node",
  "job-runtime",
  "plugin-sdk",
  "web-core",
  "ui-kit",
  "server",
  "worker",
  "plugin-host",
  "web",
  "desktop",
  "plugins",
  "plugin-template",
] as const;

export type PackageKey = (typeof PACKAGE_KEYS)[number];

interface PackageRule {
  /** Directory relative to the repository root (a regex fragment). */
  readonly dir: string;
  /** Workspace packages it may import (section 4.1, "May import"). */
  readonly allowed: readonly PackageKey[];
}

export const PACKAGE_RULES: Readonly<Record<PackageKey, PackageRule>> = {
  domain: { dir: "packages/domain", allowed: [] },
  application: { dir: "packages/application", allowed: ["domain"] },
  contracts: { dir: "packages/contracts", allowed: [] },
  // The transport-neutral core API (OQ-3 A, owner 2026-12-22).
  "core-api": { dir: "packages/core-api", allowed: ["domain", "application", "contracts"] },
  // The Node adapters and the job runtime use only the wire codecs of core-api (`ENTRY_ONLY`).
  "adapters-node": {
    dir: "packages/adapters-node",
    allowed: ["domain", "application", "contracts", "core-api"],
  },
  "job-runtime": {
    dir: "packages/job-runtime",
    allowed: ["domain", "application", "contracts", "core-api", "adapters-node"],
  },
  "plugin-sdk": { dir: "packages/plugin-sdk", allowed: ["contracts"] },
  "web-core": { dir: "packages/web-core", allowed: ["contracts"] },
  "ui-kit": { dir: "packages/ui-kit", allowed: [] },
  server: {
    dir: "apps/server",
    allowed: ["domain", "application", "contracts", "core-api", "adapters-node"],
  },
  worker: { dir: "apps/worker", allowed: ["domain", "contracts", "adapters-node", "job-runtime"] },
  "plugin-host": { dir: "apps/plugin-host", allowed: ["contracts", "adapters-node"] },
  web: { dir: "apps/web", allowed: ["web-core", "ui-kit", "contracts"] },
  // The desktop app (ADR-0006): its core process wires the server's core composition (through
  // `ENTRY_ONLY`); the web UI is the apps/web build it loads, never imported.
  desktop: {
    dir: "apps/desktop",
    allowed: ["domain", "application", "contracts", "core-api", "server"],
  },
  plugins: { dir: "plugins/[^/]+", allowed: ["plugin-sdk"] },
  "plugin-template": { dir: "templates/plugin", allowed: ["plugin-sdk"] },
};

/** Packages that must not use Node built-ins (pure TypeScript or browser code). */
export const NO_NODE_BUILTINS: readonly PackageKey[] = [
  "domain",
  "application",
  "contracts",
  "web-core",
  "ui-kit",
  "web",
];

/** Packages that must not use any third-party library (tests excepted). */
export const NO_THIRD_PARTY: readonly PackageKey[] = ["domain", "application"];

/**
 * Imports between packages that may use only one entry point of the target, a narrower API than
 * its index: the Node adapters and the job runtime share the wire codecs of core-api, never its
 * dispatcher or core wiring (which would turn the layering around).
 */
export const ENTRY_ONLY: readonly {
  readonly from: readonly PackageKey[];
  readonly to: PackageKey;
  /** The one entry point, relative to the target's directory. */
  readonly entry: string;
}[] = [
  { from: ["adapters-node", "job-runtime"], to: "core-api", entry: "src/wire/index.ts" },
  // The desktop app reuses the server's core composition and fetch transport, nothing else of it.
  { from: ["desktop"], to: "server", entry: "src/core-host.ts" },
];

/**
 * The Electron main process (and the preload and the code they share) of the desktop app: never
 * the core, which runs in its own utility process (ADR-0006), so a crash of the core cannot close
 * the windows.
 */
export const DESKTOP_MAIN_PROCESS = "^apps/desktop/src/(main|preload|shared)/";

/** Node built-ins with I/O that plugin code must never import (section 14.1). */
export const PLUGIN_FORBIDDEN_BUILTINS = [
  "fs",
  "fs/promises",
  "child_process",
  "net",
  "http",
  "https",
  "http2",
  "dgram",
  "tls",
  "worker_threads",
  "cluster",
] as const;

const TEST_FILE = "\\.test\\.tsx?$";
const THIRD_PARTY = "(^|/)node_modules/";

export function workspaceRuleName(key: PackageKey): string {
  return `workspace-imports-${key}`;
}

export function entryOnlyRuleName(key: PackageKey): string {
  return `entry-only-${key}`;
}

function forbiddenTargets(key: PackageKey): readonly PackageKey[] {
  const rule = PACKAGE_RULES[key];
  return PACKAGE_KEYS.filter((other) => other !== key && !rule.allowed.includes(other));
}

function dirsOf(keys: readonly PackageKey[]): string {
  return `^(${keys.map((key) => PACKAGE_RULES[key].dir).join("|")})/`;
}

export function buildForbiddenRules(): IForbiddenRuleType[] {
  const rules: IForbiddenRuleType[] = PACKAGE_KEYS.map((key) => ({
    name: workspaceRuleName(key),
    comment: `${key} may import only: ${PACKAGE_RULES[key].allowed.join(", ") || "nothing internal"} (brief 4.1)`,
    severity: "error",
    from: { path: `^${PACKAGE_RULES[key].dir}/` },
    to: { path: dirsOf(forbiddenTargets(key)) },
  }));

  rules.push(
    {
      name: "plugins-isolated",
      comment: "A plugin never imports another plugin",
      severity: "error",
      from: { path: "^plugins/([^/]+)/" },
      to: { path: "^plugins/", pathNot: "^plugins/$1/" },
    },
    {
      name: "no-node-builtins",
      comment: "Pure and browser packages use ports instead of Node built-ins",
      severity: "error",
      from: { path: dirsOf(NO_NODE_BUILTINS) },
      to: { dependencyTypes: ["core"] },
    },
    {
      name: "no-third-party-in-core",
      comment: "domain and application are pure TypeScript without libraries",
      severity: "error",
      from: { path: dirsOf(NO_THIRD_PARTY), pathNot: TEST_FILE },
      to: { path: THIRD_PARTY },
    },
    {
      name: "contracts-only-zod",
      comment: "contracts depend on zod only",
      severity: "error",
      from: { path: dirsOf(["contracts"]), pathNot: TEST_FILE },
      to: { path: THIRD_PARTY, pathNot: "(^|/)node_modules/zod/" },
    },
    {
      name: "core-api-only-zod",
      comment: "core-api depends on zod only (contract schemas); every other library sits behind a port",
      severity: "error",
      from: { path: dirsOf(["core-api"]), pathNot: TEST_FILE },
      to: { path: THIRD_PARTY, pathNot: "(^|/)node_modules/zod/" },
    },
    {
      name: "core-api-no-io-builtins",
      comment:
        "core-api is transport-neutral and reaches files, network and processes only through ports (OQ-3 A)",
      severity: "error",
      from: { path: dirsOf(["core-api"]) },
      to: { dependencyTypes: ["core"], path: `^(node:)?(${PLUGIN_FORBIDDEN_BUILTINS.join("|")})$` },
    },
    ...ENTRY_ONLY.map(
      ({ from, to, entry }): IForbiddenRuleType => ({
        name: entryOnlyRuleName(to),
        comment: `${from.join(" and ")} import ${to} only through ${entry}`,
        severity: "error",
        from: { path: dirsOf(from) },
        to: {
          path: `^${PACKAGE_RULES[to].dir}/`,
          pathNot: `^${PACKAGE_RULES[to].dir}/${entry.replaceAll(".", "\\.")}$`,
        },
      }),
    ),
    {
      name: "desktop-main-no-core",
      comment: "The desktop app's main process never loads the core: it runs in a utility process (ADR-0006)",
      severity: "error",
      // A test may join both sides (the scheme's two ends over an in-memory channel).
      from: { path: DESKTOP_MAIN_PROCESS, pathNot: TEST_FILE },
      to: {
        path: `^(${["core-api", "adapters-node", "job-runtime", "server", "application", "domain"].map((key) => PACKAGE_RULES[key as PackageKey].dir).join("|")}|apps/desktop/src/core)/`,
      },
    },
    {
      name: "web-core-no-react",
      comment: "web-core is frontend logic without React",
      severity: "error",
      from: { path: dirsOf(["web-core"]) },
      to: { path: "(^|/)node_modules/(react|react-dom)/" },
    },
    {
      name: "radix-only-in-ui-kit",
      comment:
        'Radix primitives are wrapped once in ui-kit (Menu, Dialog, Sheet, Toolbar, ...); apps and other packages use those (AGENTS.md "Styling")',
      severity: "error",
      from: { path: "^(packages|apps|plugins|templates)/", pathNot: "^packages/ui-kit/" },
      to: { path: "(^|/)node_modules/@radix-ui/" },
    },
    {
      name: "plugins-no-io-builtins",
      comment: "Plugin code reaches files, network and processes only through the SDK (brief 14.1)",
      severity: "error",
      // The template's packaging script and a plugin's Vite config (it copies files into `dist`)
      // are build tooling run by the author, not plugin code.
      from: {
        path: dirsOf(["plugins", "plugin-template"]),
        pathNot: ["^templates/plugin/scripts/", "^plugins/[^/]+/vite\\.config\\.ts$"],
      },
      to: { dependencyTypes: ["core"], path: `^(node:)?(${PLUGIN_FORBIDDEN_BUILTINS.join("|")})$` },
    },
    {
      name: "single-writer",
      comment:
        "Only the server persists state: the server-only adapters (SQLite, JSON state files) are imported by apps/server alone (brief principle 5)",
      severity: "error",
      from: { path: "^(packages|apps|plugins)/", pathNot: ["^apps/server/", "^packages/adapters-node/"] },
      to: { path: "^packages/adapters-node/src/server\\.ts$" },
    },
    {
      name: "single-writer-sqlite",
      comment:
        "Only adapters-node (used by the server) opens SQLite; workers and plugin code never do (brief principle 5)",
      severity: "error",
      from: {
        path: "^(packages|apps|plugins|templates)/",
        pathNot: ["^packages/adapters-node/", "^apps/server/"],
      },
      to: { dependencyTypes: ["core"], path: "^(node:)?sqlite$" },
    },
    {
      name: "ffi-only-in-test-fixtures",
      comment:
        "node:ffi is experimental and calls native code past every port; only test fixtures may use it",
      severity: "error",
      from: { pathNot: "(^|/)test-fixtures/" },
      to: { dependencyTypes: ["core"], path: "^(node:)?ffi$" },
    },
    {
      name: "no-deep-imports",
      comment: "Cross-package imports go through the package entry points only",
      severity: "error",
      from: { path: "^(packages|apps|plugins)/([^/]+)/" },
      to: {
        path: "^(packages|apps|plugins)/[^/]+/",
        pathNot: [
          "^$1/$2/",
          "^packages/[^/]+/src/index\\.tsx?$",
          "^packages/plugin-sdk/src/(server|web|testing)\\.ts$",
          // The SDK's build entry `@fdash-app/plugin-sdk/vite`, for plugin page builds (ADR-0035).
          "^packages/plugin-sdk/vite/index\\.(js|d\\.ts)$",
          "^packages/adapters-node/src/server\\.ts$",
          // The server's core composition for the desktop app (`ENTRY_ONLY`).
          "^apps/server/src/core-host\\.ts$",
          // The wire codecs of core-api, for the Node adapters and the job runtime (`ENTRY_ONLY`).
          "^packages/core-api/src/wire/index\\.ts$",
          // In-memory fakes for tests (AGENTS.md "Allowed imports").
          "^packages/(application|web-core)/src/testing/index\\.ts$",
          // The one style file (AGENTS.md "Styling"), a package export the web app imports once.
          "^packages/ui-kit/src/theme\\.css$",
        ],
      },
    },
    {
      name: "module-entry-only",
      comment:
        'A feature module is reached only through its index.ts (AGENTS.md "Features are modules"), so removing it means deleting its folder and its registry line',
      severity: "error",
      from: {
        path: "^(packages/web-core|packages/contracts|apps/web)/src/",
        pathNot: "^(packages/web-core|packages/contracts|apps/web)/src/modules/[^/]+/",
      },
      to: {
        path: "^(packages/web-core|packages/contracts|apps/web)/src/modules/[^/]+/",
        pathNot: "/index\\.tsx?$",
      },
    },
    {
      name: "modules-isolated",
      comment: "A feature module reaches another module only through that module's index.ts",
      severity: "error",
      from: { path: "^((packages/web-core|packages/contracts|apps/web)/src/modules/[^/]+)/" },
      to: {
        path: "^(packages/web-core|packages/contracts|apps/web)/src/modules/[^/]+/",
        pathNot: ["^$1/", "/index\\.tsx?$"],
      },
    },
    {
      name: "no-circular",
      comment: "Circular imports hide layering problems",
      severity: "error",
      from: {},
      to: { circular: true },
    },
    {
      name: "not-to-unresolvable",
      comment: "Every import must resolve",
      severity: "error",
      from: {},
      to: { couldNotResolve: true },
    },
  );
  return rules;
}

/** Built-in modules dependency-cruiser does not know yet; it asks for them without `node:`. */
export const BUILT_IN_MODULES = { add: ["ffi"] };

/** Resolution settings shared by the CLI configuration and the tests. */
export const RESOLVE_OPTIONS: {
  exportsFields: string[];
  conditionNames: string[];
  extensions: string[];
  mainFields: string[];
} = {
  exportsFields: ["exports"],
  conditionNames: ["@fdash-app/source", "import", "types", "default"],
  extensions: [".ts", ".tsx", ".js", ".mjs", ".d.ts"],
  mainFields: ["module", "main", "types"],
};
