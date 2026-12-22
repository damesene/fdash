import type { IForbiddenRuleType } from "dependency-cruiser";

/**
 * Dependency rules of brief section 4.1, generated from one table so the checker configuration and
 * the tests that prove each rule fails can never drift apart.
 */

export const PACKAGE_KEYS = [
  "domain",
  "application",
  "contracts",
  "adapters-node",
  "job-runtime",
  "plugin-sdk",
  "web-core",
  "ui-kit",
  "server",
  "worker",
  "plugin-host",
  "web",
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
  "adapters-node": { dir: "packages/adapters-node", allowed: ["domain", "application", "contracts"] },
  "job-runtime": {
    dir: "packages/job-runtime",
    allowed: ["domain", "application", "contracts", "adapters-node"],
  },
  "plugin-sdk": { dir: "packages/plugin-sdk", allowed: ["contracts"] },
  "web-core": { dir: "packages/web-core", allowed: ["contracts"] },
  "ui-kit": { dir: "packages/ui-kit", allowed: [] },
  server: { dir: "apps/server", allowed: ["domain", "application", "contracts", "adapters-node"] },
  worker: { dir: "apps/worker", allowed: ["domain", "contracts", "adapters-node", "job-runtime"] },
  "plugin-host": { dir: "apps/plugin-host", allowed: ["contracts", "adapters-node"] },
  web: { dir: "apps/web", allowed: ["web-core", "ui-kit", "contracts"] },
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
      // The template's packaging script is build tooling run by the author, not plugin code.
      from: { path: dirsOf(["plugins", "plugin-template"]), pathNot: "^templates/plugin/scripts/" },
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
          "^packages/adapters-node/src/server\\.ts$",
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

/** Resolution settings shared by the CLI configuration and the tests. */
export const RESOLVE_OPTIONS: {
  exportsFields: string[];
  conditionNames: string[];
  extensions: string[];
  mainFields: string[];
} = {
  exportsFields: ["exports"],
  conditionNames: ["@fdash/source", "import", "types", "default"],
  extensions: [".ts", ".tsx", ".js", ".mjs", ".d.ts"],
  mainFields: ["module", "main", "types"],
};
