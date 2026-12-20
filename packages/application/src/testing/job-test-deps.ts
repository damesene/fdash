import type { Clock } from "../ports/clock.ts";
import { FakeJobScheduler } from "./fake-job-control.ts";
import { InMemoryJobRepository } from "./in-memory-job-repository.ts";
import { InMemoryPlanStore } from "./in-memory-plan-store.ts";
import { RecordingEventPublisher } from "./recording-event-publisher.ts";
import { SequentialIdGenerator } from "./sequential-id-generator.ts";

/**
 * The job-related dependencies of `createUseCases` as fakes, for tests that do not look at jobs:
 * spread them into the deps (`{ ...jobTestDeps(clock), roots, resolver, access, settings }`).
 * `events` records what the use cases publish.
 */
export function jobTestDeps(clock: Clock) {
  const jobs = new InMemoryJobRepository();
  return {
    clock,
    plans: new InMemoryPlanStore(clock),
    jobs,
    scheduler: new FakeJobScheduler(jobs),
    ids: new SequentialIdGenerator("plan"),
    events: new RecordingEventPublisher(),
    limits: { maxWriteFileBytes: 1024 * 1024, maxUploadBytes: 1024 * 1024 },
  };
}
