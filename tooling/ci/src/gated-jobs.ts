import type { Area } from "./areas.ts";

export type System = "Linux" | "Windows";

/** One entry of a job's matrix. It is left out when it passed before with the same content. */
export interface Part {
  /** Names its record; unique among all parts. */
  readonly id: string;
  /** What the run's page shows. */
  readonly name: string;
  readonly system: System;
  /** What the steps of the job read as `matrix.<name>`. */
  readonly settings?: Readonly<Record<string, string>>;
}

export interface GatedJob {
  /** What cannot change its result. Everything else counts, also what nobody thought of (`areas.ts`). */
  readonly ignores: readonly Area[];
  /** Whether it takes the core and the plugins in Rust from the jobs `core-linux` and `core-windows`. */
  readonly usesCore: boolean;
  readonly parts: readonly Part[];
}

const linux = (id: string, name: string, settings?: Part["settings"]): Part => ({
  id,
  name,
  system: "Linux",
  ...(settings && { settings }),
});
const windows = (id: string, name: string, settings?: Part["settings"]): Part => ({
  ...linux(id, name, settings),
  system: "Windows",
});

/** Each one starts a server and builds the web app, which takes less than half a minute. */
const E2E_SHARDS = 3;

/** The jobs of `ci.yml` that a run may skip, by their id. */
const GATED_JOBS = {
  // Its tests start the built main process of the desktop app, hence not `desktop`.
  rust: {
    ignores: ["docs", "web", "browserTests", "conformance"],
    usesCore: false,
    parts: [
      linux("rust-lints-linux", "lints, Linux", { part: "lints" }),
      linux("rust-tests-linux", "tests, Linux", { part: "tests" }),
      windows("rust-lints-windows", "lints, Windows", { part: "lints" }),
      windows("rust-tests-windows", "tests, Windows", { part: "tests" }),
    ],
  },
  "rust-timing": {
    ignores: ["docs", "web", "browserTests", "conformance"],
    usesCore: false,
    parts: [linux("rust-timing", "Linux")],
  },
  "rust-plugins": {
    ignores: ["docs", "web", "browserTests", "desktop", "conformance"],
    usesCore: true,
    parts: [linux("rust-plugins", "Linux")],
  },
  // With the process suite, which bundles the desktop app too.
  conformance: {
    ignores: ["docs", "web", "browserTests"],
    usesCore: true,
    parts: [
      linux("conformance-linux", "Linux", { suite: "process" }),
      linux("conformance-oldest-node", "oldest Node", { node: "oldest" }),
      windows("conformance-windows", "Windows", { suite: "process" }),
    ],
  },
  faults: {
    ignores: ["docs", "web", "browserTests", "desktop"],
    usesCore: true,
    parts: [linux("faults-linux", "Linux"), windows("faults-windows", "Windows")],
  },
  startup: {
    ignores: ["docs", "browserTests", "desktop", "conformance"],
    usesCore: false,
    parts: [linux("startup", "Linux")],
  },
  e2e: {
    ignores: ["docs", "desktop", "conformance"],
    usesCore: true,
    parts: ["desktop-chromium", "android-chromium"].flatMap((project) =>
      Array.from({ length: E2E_SHARDS }, (_, index) => {
        const shard = `${index + 1}/${E2E_SHARDS}`;
        return linux(`e2e-${project}-${index + 1}`, `${project} ${shard}`, { project, shard });
      }),
    ),
  },
  desktop: {
    ignores: ["docs", "conformance"],
    usesCore: true,
    parts: [windows("desktop-windows", "Windows")],
  },
  // Its build context has all of `apps` and `tooling`.
  docker: { ignores: ["docs", "browserTests"], usesCore: false, parts: [linux("docker", "Linux")] },
} as const satisfies Record<string, GatedJob>;

type GatedJobId = keyof typeof GATED_JOBS;

export const gatedJobs = Object.entries(GATED_JOBS) as readonly (readonly [GatedJobId, GatedJob])[];

/** The jobs that build the core for the others, by the system. */
export const CORE_JOBS = { Linux: "core-linux", Windows: "core-windows" } as const satisfies Record<
  System,
  string
>;

/** The jobs that run whatever changed: they are quick, or their answer changes without a change of the content. */
export const CONSTANT_JOBS = [
  "plan",
  "windows-image",
  "static",
  "types",
  "test",
  "windows",
  "crates",
] as const;

/**
 * What cannot change the executables of the core and the components of the plugins. The conformance suite counts,
 * because it says how the worker with bad disks is built.
 */
export const CORE_IGNORES = ["docs", "web", "browserTests", "desktop"] as const satisfies readonly Area[];
