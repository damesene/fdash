import type { InstanceConfig } from "../instance-config.ts";

/** The brief's defaults, with optional overrides for one test. */
export function testInstanceConfig(overrides: Partial<InstanceConfig> = {}): InstanceConfig {
  return {
    jobs: {
      maxConcurrent: 4,
      maxConcurrentPerRoot: 2,
      fastLaneSlots: 2,
      retentionDays: 30,
      draftExpiryHours: 24,
      cancelGraceSeconds: 5,
      heartbeatTimeoutSeconds: 15,
      verifyCrossDeviceMoveWithChecksum: false,
      synchronousFileCalls: true,
      maxWriteFileBytes: 1024 * 1024,
    },
    plans: { ttlMinutes: 30, maxPerUser: 50, maxTotalMegabytes: 50 },
    uploads: { maxFileMegabytes: 4096 },
    plugins: { idleShutdownMinutes: 5, callTimeoutSeconds: 5 },
    ...overrides,
  };
}
