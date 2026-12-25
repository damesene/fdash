import { z } from "zod";
import type { MemoryFigures } from "./memory-measures.ts";

/**
 * The result file of one benchmark run (docs/benchmarks.md "Result file"). Versioned so results of
 * different cores and suite versions can be compared later: a change that renames or removes a
 * field bumps `schema`, an added optional field does not.
 */
export const RESULT_SCHEMA_VERSION = "fdash-bench/1";

const SummarySchema = z.object({ median: z.number(), p95: z.number(), min: z.number(), max: z.number() });

const MetricSchema = z.object({
  unit: z.string(),
  samples: z.array(z.number()),
  ...SummarySchema.shape,
});

/** The figures of the run's platform (`memory-measures.ts`): PSS and RSS on Linux, the private ones on Windows. */
const MemoryFiguresSchema = z.object({
  pssKiB: z.number().optional(),
  rssKiB: z.number().optional(),
  privateWorkingSetKiB: z.number().optional(),
  privateBytesKiB: z.number().optional(),
}) satisfies z.ZodType<MemoryFigures>;

/** Memory of one role (server, worker, plugin-host, plugin-sandbox, ...) in one snapshot. */
const RoleMemorySchema = z.object({ ...MemoryFiguresSchema.shape, processes: z.int() });

const MemorySnapshotSchema = z.object({
  ...MemoryFiguresSchema.shape,
  processes: z.int(),
  byRole: z.record(z.string(), RoleMemorySchema),
});

const MemoryReportSchema = z.object({
  /** Right before the scenario's first repetition. */
  idle: MemorySnapshotSchema,
  /** Largest totals seen while the scenario ran, and per role its largest values. */
  peak: MemorySnapshotSchema,
  /** After the scenario's last repetition and a pause (one second; 0.1 s in smoke mode). */
  after: MemorySnapshotSchema,
  /** `peak` without the plugin hosts and sandboxes, which are the same Node program under every core. */
  peakWithoutPlugins: MemorySnapshotSchema.optional(),
  samples: z.int(),
});

const CpuReportSchema = z.object({
  /** CPU time of the whole process tree, exact (children's time arrives when they are reaped). */
  totalMs: z.number(),
  /** CPU time of the core's main process alone. */
  serverMs: z.number(),
  /** Per role, from samples: a process that ends between two samples loses its last interval. */
  byRoleMs: z.record(z.string(), z.number()),
});

/**
 * What was measured: the core started with `--command`, one already running (`--url`) or the release build of
 * the core (`--matrix`). Older results also have the former Node core, bundled or as `tsc` wrote it.
 */
const RuntimeSchema = z.enum(["bundle", "tsc", "command", "attached", "rust-release"]);

const PluginFormSchema = z.enum(["javascript", "wasm"]);

const EventReportSchema = z.object({
  count: z.int(),
  bytes: z.int(),
  perSecond: z.number(),
  byType: z.record(z.string(), z.int()),
});

/** What the core answered, without times and ids: the same for every core (`answers.ts`). */
const AnswerSchema = z.object({ digest: z.string(), excerpt: z.string() });

const ScenarioResultSchema = z.object({
  id: z.string(),
  title: z.string(),
  status: z.enum(["ok", "unsupported", "failed"]),
  reason: z.string().optional(),
  warmup: z.int(),
  repetitions: z.int(),
  wallMs: z.number(),
  parameters: z.record(z.string(), z.union([z.string(), z.number()])),
  metrics: z.record(z.string(), MetricSchema),
  memory: MemoryReportSchema.optional(),
  cpu: CpuReportSchema.optional(),
  events: EventReportSchema.optional(),
  answer: AnswerSchema.optional(),
});

const MachineSchema = z.object({
  cpuModel: z.string(),
  cores: z.int(),
  memoryMiB: z.number(),
  os: z.string(),
  kernel: z.string(),
  arch: z.string(),
  node: z.string(),
  loadAverageBefore: z.array(z.number()),
  loadAverageAfter: z.array(z.number()),
  freeDiskMiB: z.number().optional(),
});

export const BenchResultSchema = z.object({
  schema: z.literal(RESULT_SCHEMA_VERSION),
  startedAt: z.string(),
  finishedAt: z.string(),
  mode: z.enum(["full", "smoke"]),
  core: z.object({
    /** A free label (`node`, `rust`), from `--label`. */
    label: z.string(),
    /** `version` of `GET /api/v1/health`. */
    build: z.string(),
    apiVersion: z.string().optional(),
    command: z.string().optional(),
    /** Variables that make this core what it is, besides those every core gets. */
    env: z.record(z.string(), z.string()).optional(),
    /** Missing in results written before the field existed, such as the 2026-12-23 baseline (`tsc`). */
    runtime: RuntimeSchema.optional(),
    /**
     * The form of the server code of each built-in plugin that has some, by its id. Missing in results written before the
     * field existed (plugins were JavaScript then) and for a core that was already running.
     */
    plugins: z.record(z.string(), PluginFormSchema).optional(),
    baseUrl: z.string(),
    commit: z.string().optional(),
  }),
  machine: MachineSchema,
  memorySupported: z.boolean(),
  scenarios: z.array(ScenarioResultSchema),
});

export type Runtime = z.infer<typeof RuntimeSchema>;
/** The forms of the plugins by their id. */
export type PluginForms = Readonly<Record<string, z.infer<typeof PluginFormSchema>>>;
export type Metric = z.infer<typeof MetricSchema>;
export type MemorySnapshot = z.infer<typeof MemorySnapshotSchema>;
export type MemoryReport = z.infer<typeof MemoryReportSchema>;
export type CpuReport = z.infer<typeof CpuReportSchema>;
export type EventReport = z.infer<typeof EventReportSchema>;
export type ScenarioResult = z.infer<typeof ScenarioResultSchema>;
export type Machine = z.infer<typeof MachineSchema>;
export type BenchResult = z.infer<typeof BenchResultSchema>;
