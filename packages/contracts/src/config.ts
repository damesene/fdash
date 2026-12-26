import { z } from "zod";
import { ROOT_ID_PATTERN } from "./common.ts";

/**
 * Schema of `/config/fdash.toml` with the brief's defaults. Unknown keys are rejected so that a typo
 * stops startup instead of being ignored.
 */

const positiveInt = z.int().positive();

export const RootConfigSchema = z.strictObject({
  id: z.string().regex(ROOT_ID_PATTERN, "Root id must match ^[a-z0-9][a-z0-9_-]{0,31}$"),
  /** OS location of the root inside the container (or on the desktop machine). */
  path: z.string().min(1),
  writable: z.boolean().default(true),
  label: z.string().min(1).optional(),
  /**
   * The root follows the Windows character rules (an SMB or NTFS volume): names with
   * `< > : " \\ | ? *`, device names and a trailing dot or space are found before a copy writes
   * anything (G45). Writable roots are probed at startup; this declares it where the probe cannot
   * tell (a read-only root, a share that maps such characters). Whether names must be UTF-8 stays
   * as the platform and the probe say.
   */
  windowsNames: z.boolean().optional(),
});

/** Version of the `fdash.toml` format. Older files are migrated by the loader (D1). */
export const CONFIG_VERSION = 1;

const SERVER_DEFAULTS = { host: "127.0.0.1", port: 8080, publicUrl: null, logLevel: "info" } as const;
const JOBS_DEFAULTS = {
  maxConcurrent: 4,
  maxConcurrentPerRoot: 2,
  fastLaneSlots: 2,
  retentionDays: 30,
  draftExpiryHours: 24,
  cancelGraceSeconds: 5,
  heartbeatTimeoutSeconds: 15,
  verifyCrossDeviceMoveWithChecksum: false,
  synchronousFileCalls: true,
} as const;
const PLANS_DEFAULTS = {
  ttlMinutes: 30,
  maxPerUser: 50,
  maxTotalMegabytes: 50,
  maxWriteFileKilobytes: 1024,
} as const;
/**
 * Upper bound of `plans.maxWriteFileKilobytes` (P-13): a plugin hands its plan to the core in a JSON
 * message, so `writeFile` content stays within the "about 1 MiB" a message may carry (principle 15).
 */
export const MAX_WRITE_FILE_KILOBYTES = 1024;
const UPLOADS_DEFAULTS = { maxFileMegabytes: 4096 } as const;
/** Heap limit of one plugin process when `plugins.maxHeapMegabytes` is not set (M5-17). */
export const DEFAULT_PLUGIN_MAX_HEAP_MEGABYTES = 256;
/** Memory limit of one WebAssembly plugin in the Rust core when `plugins.maxWasmMegabytes` is not set (ADR-0042). */
export const DEFAULT_PLUGIN_MAX_WASM_MEGABYTES = 512;
/**
 * Resident set above which a plugin host is started afresh between calls (ADR-0034 follow-up d):
 * the largest plugin measured (the renditions plugin with libvips) peaked at about 230 to 350 MB, so
 * twice that is a leak or a codec's linear memory that never shrinks.
 */
export const DEFAULT_PLUGIN_RECYCLE_ABOVE_MEGABYTES = 600;
const PLUGINS_DEFAULTS = {
  idleShutdownMinutes: 5,
  callTimeoutSeconds: 5,
  maxHeapMegabytes: DEFAULT_PLUGIN_MAX_HEAP_MEGABYTES,
  maxWasmMegabytes: DEFAULT_PLUGIN_MAX_WASM_MEGABYTES,
  recycleAboveMegabytes: DEFAULT_PLUGIN_RECYCLE_ABOVE_MEGABYTES,
} as const;

const DESKTOP_DEFAULTS = { drives: true } as const;
const RENDITIONS_DEFAULTS = { cacheMegabytes: 1024, renderTimeoutSeconds: 15 } as const;

/**
 * Only constructs that convert to JSON Schema without loss (C2): defaults are plain values, and
 * rules JSON Schema cannot state (unique root ids) are checked by the loader.
 */
export const FdashConfigSchema = z.strictObject({
  version: z.literal(CONFIG_VERSION),
  server: z
    .strictObject({
      host: z.string().min(1).default(SERVER_DEFAULTS.host),
      port: z.int().min(1).max(65_535).default(SERVER_DEFAULTS.port),
      publicUrl: z.url().nullable().default(SERVER_DEFAULTS.publicUrl),
      logLevel: z
        .enum(["trace", "debug", "info", "warn", "error", "fatal"])
        .default(SERVER_DEFAULTS.logLevel),
    })
    .default(SERVER_DEFAULTS),
  /** Root ids must be unique; the loader reports duplicates. */
  roots: z.array(RootConfigSchema).min(1, "At least one root is required"),
  jobs: z
    .strictObject({
      maxConcurrent: positiveInt.default(JOBS_DEFAULTS.maxConcurrent),
      maxConcurrentPerRoot: positiveInt.default(JOBS_DEFAULTS.maxConcurrentPerRoot),
      /** Extra slots for small metadata plans; `0` turns the fast lane off (they use the normal lane). */
      fastLaneSlots: z.int().nonnegative().default(JOBS_DEFAULTS.fastLaneSlots),
      retentionDays: positiveInt.default(JOBS_DEFAULTS.retentionDays),
      draftExpiryHours: positiveInt.default(JOBS_DEFAULTS.draftExpiryHours),
      cancelGraceSeconds: positiveInt.default(JOBS_DEFAULTS.cancelGraceSeconds),
      heartbeatTimeoutSeconds: positiveInt.default(JOBS_DEFAULTS.heartbeatTimeoutSeconds),
      verifyCrossDeviceMoveWithChecksum: z.boolean().default(JOBS_DEFAULTS.verifyCrossDeviceMoveWithChecksum),
      /**
       * Job workers call the filesystem synchronously for metadata and small files, which makes jobs
       * on many small files several times faster (ADR-0039). `false` makes every call asynchronous.
       */
      synchronousFileCalls: z.boolean().default(JOBS_DEFAULTS.synchronousFileCalls),
    })
    .default(JOBS_DEFAULTS),
  plans: z
    .strictObject({
      ttlMinutes: positiveInt.default(PLANS_DEFAULTS.ttlMinutes),
      maxPerUser: positiveInt.default(PLANS_DEFAULTS.maxPerUser),
      maxTotalMegabytes: positiveInt.default(PLANS_DEFAULTS.maxTotalMegabytes),
      /** Size limit of `writeFile` content (brief: default 1 MiB), at most `MAX_WRITE_FILE_KILOBYTES`. */
      maxWriteFileKilobytes: positiveInt
        .max(MAX_WRITE_FILE_KILOBYTES)
        .default(PLANS_DEFAULTS.maxWriteFileKilobytes),
    })
    .default(PLANS_DEFAULTS),
  uploads: z
    .strictObject({ maxFileMegabytes: positiveInt.default(UPLOADS_DEFAULTS.maxFileMegabytes) })
    .default(UPLOADS_DEFAULTS),
  plugins: z
    .strictObject({
      idleShutdownMinutes: positiveInt.default(PLUGINS_DEFAULTS.idleShutdownMinutes),
      callTimeoutSeconds: positiveInt.default(PLUGINS_DEFAULTS.callTimeoutSeconds),
      /**
       * Heap limit of every plugin process, host and job sandbox alike (Node's
       * `--max-old-space-size`, M5-17): a runaway plugin ends as crashed instead of taking the
       * container's memory. WebAssembly linear memory is not counted in it.
       */
      maxHeapMegabytes: z.int().min(32).default(PLUGINS_DEFAULTS.maxHeapMegabytes),
      /**
       * What the memories and tables of a WebAssembly plugin may take together in the Rust core, which runs
       * them without Node (ADR-0042). A plugin that needs more ends as crashed.
       */
      maxWasmMegabytes: z.int().min(32).max(4096).default(PLUGINS_DEFAULTS.maxWasmMegabytes),
      /**
       * A plugin host whose resident set (heap, WebAssembly memory and buffers together) is above
       * this after its calls is stopped and started afresh before the next call, never during one.
       */
      recycleAboveMegabytes: z.int().min(64).default(PLUGINS_DEFAULTS.recycleAboveMegabytes),
    })
    .default(PLUGINS_DEFAULTS),
  /** Thumbnails and previews made by plugins (ADR-0034). */
  renditions: z
    .strictObject({
      /** Size of the rendition cache in `<config>/cache/renditions`; the oldest used go first. */
      cacheMegabytes: positiveInt.default(RENDITIONS_DEFAULTS.cacheMegabytes),
      /** How long one render may take before its plugin process is killed and started again. */
      renderTimeoutSeconds: positiveInt.default(RENDITIONS_DEFAULTS.renderTimeoutSeconds),
    })
    .default(RENDITIONS_DEFAULTS),
  /** What only the desktop app reads; a server ignores it. */
  desktop: z
    .strictObject({
      /**
       * Every drive of the machine is a root too (ADR-0044), after those in `roots`. A root with the
       * id or the path of a drive stands for it.
       */
      drives: z.boolean().default(DESKTOP_DEFAULTS.drives),
    })
    .default(DESKTOP_DEFAULTS),
});

export type FdashConfigInput = z.input<typeof FdashConfigSchema>;
export type FdashConfig = z.output<typeof FdashConfigSchema>;
export type RootConfig = z.output<typeof RootConfigSchema>;
