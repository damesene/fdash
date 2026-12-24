/**
 * The test suites, by what a test needs (docs/testing.md "Test suites"). Every test file belongs to
 * exactly one suite (`test-suites.test.ts` fails otherwise), so a new file can never silently stop
 * running. Tests that start long-lived processes (workers, plugin hosts) belong to the process
 * suite; a test may run a short command that ends within the call (`execFileSync("mkfifo", ...)`)
 * only in the node or process suite. CI runs each suite in its own job; `vitest.config.ts` turns them into Vitest projects.
 */
export interface TestSuite {
  readonly name: "unit" | "web" | "node" | "process";
  readonly description: string;
  readonly include: readonly string[];
  readonly exclude: readonly string[];
  /**
   * Whether every test file gets fresh modules and a fresh environment. Without it, the files of
   * one Vitest worker share them, which saves most of the import and DOM setup time;
   * `shared-environment-guard.ts` then makes sure a file leaves nothing behind.
   */
  readonly isolate: boolean;
}

const COMMON_EXCLUDE = ["**/node_modules/**", "**/dist/**", "**/*.perf.test.{ts,tsx}"] as const;

/**
 * Timing tests (`*.perf.test.ts`) run apart from every suite, one file at a time
 * (`vitest.perf.config.ts`, which takes these globs). Every perf file must match one of them.
 */
export const PERF_INCLUDE = [
  "{apps,packages,plugins}/*/src/**/*.perf.test.{ts,tsx}",
  "tooling/*/src/**/*.perf.test.ts",
] as const;
const PROCESS_TESTS = "**/*.process.test.{ts,tsx}";

export const TEST_SUITES: readonly TestSuite[] = [
  {
    name: "unit",
    description:
      "Pure logic: no disk, network, processes or DOM (domain, application, contracts, core-api, web-core, rules)",
    include: [
      "packages/{domain,application,contracts,core-api,web-core,plugin-sdk}/src/**/*.test.{ts,tsx}",
      "tooling/*/src/**/*.test.ts",
    ],
    exclude: [...COMMON_EXCLUDE, PROCESS_TESTS],
    isolate: false,
  },
  {
    name: "web",
    description: "React UI and browser adapters in a simulated DOM (apps/web, ui-kit)",
    include: ["{apps/web,packages/ui-kit}/src/**/*.test.{ts,tsx}"],
    exclude: [...COMMON_EXCLUDE, PROCESS_TESTS],
    isolate: false,
  },
  {
    name: "node",
    description:
      "Node adapters, job runtime, server and the desktop app's main process in one process, with real temp folders and SQLite",
    include: [
      "{packages/adapters-node,packages/job-runtime,apps/server,apps/worker,apps/plugin-host,apps/desktop}/src/**/*.test.{ts,tsx}",
      "plugins/*/src/**/*.test.{ts,tsx}",
      "templates/plugin/src/**/*.test.ts",
    ],
    exclude: [...COMMON_EXCLUDE, PROCESS_TESTS],
    isolate: false,
  },
  {
    name: "process",
    description: "Real worker and plugin processes: isolation, crashes, kills (needs `tsc -b` first)",
    include: [`{apps,packages,plugins}/*/src/${PROCESS_TESTS}`, `tooling/*/src/${PROCESS_TESTS}`],
    exclude: [...COMMON_EXCLUDE],
    // Few files, each bound by the processes it starts: sharing would save little.
    isolate: true,
  },
];
