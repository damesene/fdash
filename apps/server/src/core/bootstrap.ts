import {
  type AccessPolicy,
  type BookmarkRepository,
  type Clock,
  createUseCases,
  type EventPublisher,
  type IdentityProvider,
  type IdGenerator,
  JobCoordinator,
  type JobRepository,
  type Logger,
  Maintenance,
  type PlanStore,
  type RootRegistry,
  RootResolver,
  type TabSetRepository,
  type UseCases,
  type UserSettingsRepository,
  type WorkerPool,
} from "@fdash/application";

/** Limits from `fdash.yaml` the core enforces. */
interface CoreLimits {
  readonly maxConcurrent: number;
  readonly maxConcurrentPerRoot: number;
  readonly fastLaneSlots: number;
  readonly maxWriteFileBytes: number;
  readonly maxUploadBytes: number;
  /** Finished jobs are pruned this long after they finished (`jobs.retentionDays`). */
  readonly jobRetentionMs: number;
  /** Drafts are pruned this long after they were created (`jobs.draftExpiryHours`). */
  readonly draftExpiryMs: number;
}

/**
 * Everything the core needs from the outside world, as ports. The composition root (this app's
 * `main.ts`, or a future desktop shell) chooses the implementations.
 */
export interface CoreDependencies {
  readonly roots: RootRegistry;
  readonly identity: IdentityProvider;
  readonly access: AccessPolicy;
  readonly logger: Logger;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly settings: UserSettingsRepository;
  readonly tabSets: TabSetRepository;
  readonly bookmarks: BookmarkRepository;
  readonly jobs: JobRepository;
  readonly plans: PlanStore;
  readonly pool: WorkerPool;
  readonly events: EventPublisher;
  readonly limits: CoreLimits;
}

/** How long a mounted archive nobody uses stays open (brief 5.3). */
const MOUNT_IDLE_GRACE_MS = 60_000;

/** The wired core: use cases plus the ports a transport needs directly. */
export interface Core {
  readonly identity: IdentityProvider;
  readonly logger: Logger;
  readonly useCases: UseCases;
  /** Started by the composition root after wiring (recovery of interrupted jobs, brief 7.4). */
  readonly coordinator: JobCoordinator;
  /** Plan sweep and job pruning; the composition root runs it at startup and periodically. */
  readonly maintenance: Maintenance;
}

/**
 * Wires use cases from ports. Transport-agnostic and cheap: no scanning, no plugin activation and no
 * network calls happen here (brief 14, startup constraint). Job recovery starts with
 * `core.coordinator.start()`.
 */
export function createCore(deps: CoreDependencies): Core {
  const { maxWriteFileBytes, maxUploadBytes, jobRetentionMs, draftExpiryMs, ...jobLimits } = deps.limits;
  const coordinator = new JobCoordinator({
    jobs: deps.jobs,
    pool: deps.pool,
    events: deps.events,
    clock: deps.clock,
    logger: deps.logger,
    limits: jobLimits,
  });
  return {
    identity: deps.identity,
    logger: deps.logger,
    coordinator,
    maintenance: new Maintenance({
      plans: deps.plans,
      jobs: deps.jobs,
      scheduler: coordinator,
      clock: deps.clock,
      logger: deps.logger,
      jobRetentionMs,
      draftExpiryMs,
    }),
    useCases: createUseCases({
      roots: deps.roots,
      resolver: new RootResolver({
        registry: deps.roots,
        clock: deps.clock,
        idleGraceMs: MOUNT_IDLE_GRACE_MS,
      }),
      access: deps.access,
      settings: deps.settings,
      tabSets: deps.tabSets,
      bookmarks: deps.bookmarks,
      events: deps.events,
      jobs: deps.jobs,
      plans: deps.plans,
      scheduler: coordinator,
      ids: deps.ids,
      clock: deps.clock,
      limits: { maxWriteFileBytes, maxUploadBytes },
    }),
  };
}
