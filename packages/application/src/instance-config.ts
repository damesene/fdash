/**
 * Instance-wide values from `fdash.yaml` that the core needs. Read once at startup and never changed
 * by the app. Transport settings (host, port, public URL) and OS paths of roots are not part of it:
 * they belong to the composition root and the adapters.
 */
export interface InstanceConfig {
  readonly jobs: {
    readonly maxConcurrent: number;
    readonly maxConcurrentPerRoot: number;
    readonly fastLaneSlots: number;
    readonly retentionDays: number;
    readonly draftExpiryHours: number;
    readonly cancelGraceSeconds: number;
    readonly heartbeatTimeoutSeconds: number;
    readonly verifyCrossDeviceMoveWithChecksum: boolean;
    readonly synchronousFileCalls: boolean;
    /** Maximum size of `writeFile` content in bytes (brief: default 1 MiB). */
    readonly maxWriteFileBytes: number;
  };
  readonly plans: {
    readonly ttlMinutes: number;
    readonly maxPerUser: number;
    readonly maxTotalMegabytes: number;
  };
  readonly uploads: {
    readonly maxFileMegabytes: number;
  };
  readonly plugins: {
    readonly idleShutdownMinutes: number;
    readonly callTimeoutSeconds: number;
  };
}
