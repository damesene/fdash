import { domainError, err } from "@fdash/domain";
import { PluginManager } from "../plugins/plugin-manager.ts";
import type { Clock } from "../ports/clock.ts";
import { FakeJobScheduler } from "./fake-job-control.ts";
import { InMemoryJobRepository } from "./in-memory-job-repository.ts";
import { InMemoryPlanStore } from "./in-memory-plan-store.ts";
import { InMemoryPluginDiscovery, InMemoryPluginStateRepository } from "./plugin-fakes.ts";
import { RecordingEventPublisher } from "./recording-event-publisher.ts";
import { RecordingLogger } from "./recording-logger.ts";
import { SequentialIdGenerator } from "./sequential-id-generator.ts";

/**
 * The job-related dependencies of `createUseCases` as fakes, plus a plugin manager without plugins,
 * for tests that do not look at jobs or plugins: spread them into the deps
 * (`{ ...jobTestDeps(clock), roots, resolver, access, settings }`). `events` records what the use
 * cases publish.
 */
export function jobTestDeps(clock: Clock) {
  const jobs = new InMemoryJobRepository();
  const events = new RecordingEventPublisher();
  return {
    clock,
    plans: new InMemoryPlanStore(clock),
    jobs,
    scheduler: new FakeJobScheduler(jobs),
    ids: new SequentialIdGenerator("plan"),
    events,
    plugins: new PluginManager({
      discovery: new InMemoryPluginDiscovery(),
      state: new InMemoryPluginStateRepository(),
      events,
      logger: new RecordingLogger(),
      offer: { sdkVersions: ["0.1.0"], capabilities: [] },
    }),
    pluginHosts: {
      stop: async () => undefined,
      call: async (pluginId: string) =>
        err(domainError("PLUGIN_ERROR", "No plugin hosts in this test", { pluginId })),
    },
    limits: { maxWriteFileBytes: 1024 * 1024, maxUploadBytes: 1024 * 1024 },
  };
}
