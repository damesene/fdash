import type { Clock } from "@fdash/application";
import {
  FakeWorkerPool,
  InMemoryJobRepository,
  InMemoryPlanStore,
  RecordingEventPublisher,
  SequentialIdGenerator,
} from "@fdash/application/testing";

/**
 * The job ports of `createCore` as in-memory fakes, for transport tests:
 * `createCore({ ...jobTestDeps(clock), roots, identity, ... })`.
 */
export function jobTestDeps(clock: Clock) {
  return {
    ids: new SequentialIdGenerator("id"),
    jobs: new InMemoryJobRepository(),
    plans: new InMemoryPlanStore(clock),
    pool: new FakeWorkerPool(),
    events: new RecordingEventPublisher(),
    limits: {
      maxConcurrent: 4,
      maxConcurrentPerRoot: 2,
      fastLaneSlots: 2,
      maxWriteFileBytes: 1024 * 1024,
      maxUploadBytes: 1024 * 1024,
      jobRetentionMs: 30 * 24 * 60 * 60 * 1000,
      draftExpiryMs: 24 * 60 * 60 * 1000,
    },
  };
}
