import type { Clock } from "@fdash-app/application";
import { DEFAULT_CRASH_POLICY } from "@fdash-app/application";
import {
  FakePluginHostPool,
  FakeUrlSigner,
  FakeWorkerPool,
  InMemoryJobRepository,
  InMemoryPlanStore,
  InMemoryPluginAssetReader,
  InMemoryPluginDiscovery,
  InMemoryPluginStateRepository,
  RecordingEventPublisher,
  SequentialIdGenerator,
} from "@fdash-app/application/testing";

/**
 * The job ports of `createCore` as in-memory fakes, and plugin ports without plugins, for transport
 * tests: `createCore({ ...jobTestDeps(clock), roots, identity, ... })`.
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
    plugins: {
      discovery: new InMemoryPluginDiscovery(),
      state: new InMemoryPluginStateRepository(),
      hosts: new FakePluginHostPool(),
      offer: { sdkVersions: ["0.1.0"], capabilities: [] },
      limits: { callTimeoutMs: 5_000, idleMs: 5 * 60_000, crashPolicy: DEFAULT_CRASH_POLICY },
      assets: new InMemoryPluginAssetReader(),
      urlSigner: new FakeUrlSigner(),
    },
  };
}
