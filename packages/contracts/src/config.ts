import { z } from "zod";
import { ROOT_ID_PATTERN } from "./common.ts";

/**
 * Schema of `/config/fdash.yaml` with the brief's defaults. Unknown keys are rejected so that a typo
 * stops startup instead of being ignored.
 */

const positiveInt = z.int().positive();

export const RootConfigSchema = z.strictObject({
  id: z.string().regex(ROOT_ID_PATTERN, "Root id must match ^[a-z0-9][a-z0-9_-]{0,31}$"),
  /** OS location of the root inside the container (or on the desktop machine). */
  path: z.string().min(1),
  writable: z.boolean().default(true),
  label: z.string().min(1).optional(),
});

export const FdashConfigSchema = z.strictObject({
  server: z
    .strictObject({
      host: z.string().min(1).default("127.0.0.1"),
      port: z.int().min(1).max(65_535).default(8080),
      publicUrl: z.url().nullable().default(null),
      logLevel: z.enum(["trace", "debug", "info", "warn", "error", "fatal"]).default("info"),
    })
    .prefault({}),
  roots: z
    .array(RootConfigSchema)
    .min(1, "At least one root is required")
    .superRefine((roots, ctx) => {
      const seen = new Set<string>();
      for (const root of roots) {
        if (seen.has(root.id)) {
          ctx.addIssue({ code: "custom", message: `Duplicate root id '${root.id}'` });
        }
        seen.add(root.id);
      }
    }),
  jobs: z
    .strictObject({
      maxConcurrent: positiveInt.default(4),
      maxConcurrentPerRoot: positiveInt.default(2),
      fastLaneSlots: z.int().nonnegative().default(2),
      retentionDays: positiveInt.default(30),
      draftExpiryHours: positiveInt.default(24),
      cancelGraceSeconds: positiveInt.default(5),
      heartbeatTimeoutSeconds: positiveInt.default(15),
      verifyCrossDeviceMoveWithChecksum: z.boolean().default(false),
    })
    .prefault({}),
  plans: z
    .strictObject({
      ttlMinutes: positiveInt.default(30),
      maxPerUser: positiveInt.default(50),
      maxTotalMegabytes: positiveInt.default(50),
      /** Size limit of `writeFile` content (brief: default 1 MiB). */
      maxWriteFileKilobytes: positiveInt.default(1024),
    })
    .prefault({}),
  uploads: z.strictObject({ maxFileMegabytes: positiveInt.default(4096) }).prefault({}),
  plugins: z
    .strictObject({
      idleShutdownMinutes: positiveInt.default(5),
      callTimeoutSeconds: positiveInt.default(5),
    })
    .prefault({}),
});

export type FdashConfigInput = z.input<typeof FdashConfigSchema>;
export type FdashConfig = z.output<typeof FdashConfigSchema>;
export type RootConfig = z.output<typeof RootConfigSchema>;
