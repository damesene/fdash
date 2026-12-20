import type { ConflictResolution, VfsPath } from "@fdash/domain";

/** A question a running job asks the user. In v1 the only kind is a conflict. */
export interface JobQuestion {
  readonly questionId: string;
  readonly kind: "conflict";
  readonly source: VfsPath;
  readonly target: VfsPath;
  /** Facts that help the user decide; sizes in bytes, times in ms since the epoch. */
  readonly sourceSize?: number;
  readonly targetSize?: number;
  readonly sourceMtimeMs?: number;
  readonly targetMtimeMs?: number;
}

/** The user's answer to a {@link JobQuestion}. */
export interface JobAnswer {
  readonly questionId: string;
  readonly resolution: ConflictResolution;
  /** Apply the same resolution to every remaining conflict of the job. */
  readonly applyToAll: boolean;
}
