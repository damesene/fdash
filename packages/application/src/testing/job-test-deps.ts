import { domainError, err } from "@fdash-app/domain";
import { JobCoordinator } from "../jobs/job-coordinator.ts";
import { PluginManager } from "../plugins/plugin-manager.ts";
import type { Clock } from "../ports/clock.ts";
import { FakeJobScheduler, FakeWorkerPool } from "./fake-job-control.ts";
import { InMemoryJobRepository } from "./in-memory-job-repository.ts";
import { InMemoryPlanStore } from "./in-memory-plan-store.ts";
import { InMemoryPluginDiscovery, InMemoryPluginStateRepository } from "./plugin-fakes.ts";
import { FakeUrlSigner, InMemoryPluginAssetReader } from "./plugin-page-fakes.ts";
import { RecordingEventPublisher } from "./recording-event-publisher.ts";
import { RecordingLogger } from "./recording-logger.ts";
import { SequentialIdGenerator } from "./sequential-id-generator.ts";

/**
 * The job-related dependencies of `createUseCases` as fakes, plus a plugin manager without plugins,
 * for tests that do not look at jobs or plugins: spread them into the deps
 * (`{ ...jobTestDeps(clock), roots, resolver, access, settings }`). `events` records what the use
 * cases publish. `uploads` are a real coordinator's upload jobs on the same repository (an upload
 * needs no worker), `downloads` its download jobs; `scheduler` is a fake, so cancelling an upload needs the coordinator itself.
 */
export function jobTestDeps(clock: Clock) {
  const jobs = new InMemoryJobRepository();
  const events = new RecordingEventPublisher();
  const logger = new RecordingLogger();
  const coordinator = new JobCoordinator({
    jobs,
    pool: new FakeWorkerPool(),
    events,
    clock,
    logger,
    limits: { maxConcurrent: 4, maxConcurrentPerRoot: 2, fastLaneSlots: 2 },
  });
  return {
    clock,
    plans: new InMemoryPlanStore(clock),
    jobs,
    scheduler: new FakeJobScheduler(jobs),
    uploads: coordinator.uploads,
    downloads: coordinator.downloads,
    ids: new SequentialIdGenerator("plan"),
    events,
    plugins: new PluginManager({
      discovery: new InMemoryPluginDiscovery(),
      state: new InMemoryPluginStateRepository(),
      events,
      logger,
      offer: { sdkVersions: ["0.1.0"], capabilities: [] },
    }),
    pluginHosts: {
      stop: async () => undefined,
      call: async (pluginId: string) =>
        err(domainError("PLUGIN_ERROR", "No plugin hosts in this test", { pluginId })),
    },
    limits: { maxWriteFileBytes: 1024 * 1024, maxUploadBytes: 1024 * 1024 },
    pluginAssets: new InMemoryPluginAssetReader(),
    urlSigner: new FakeUrlSigner(),
  };
}
