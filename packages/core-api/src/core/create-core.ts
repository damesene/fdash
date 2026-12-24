import {
  type AccessPolicy,
  type ApplicationLifecycle,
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
  type PluginAssetReader,
  type PluginDiscovery,
  PluginHostCoordinator,
  type PluginHostLimits,
  type PluginHostOffer,
  type PluginHostPool,
  type PluginKvStore,
  PluginManager,
  PluginMountFactory,
  type PluginPackageManager,
  type PluginSettingsRepository,
  type PluginShutdownDeps,
  type PluginStateRepository,
  PluginTasks,
  type RenditionCache,
  RestartCoordinator,
  type RootRegistry,
  RootResolver,
  stoppingPluginDirectory,
  type UrlSigner,
  type UseCases,
  type UserDataStore,
  type UserSettingsRepository,
  type WorkerPool,
} from "@fdash-app/application";
import { USER_DATA_DEFINITIONS, type UserDataDefinition } from "@fdash-app/contracts";
import { OWNER_IDENTITY, type RenditionLimits } from "@fdash-app/domain";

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
  /** Features' per-user data (ADR-0032). */
  readonly userData: UserDataStore;
  /** The declared keys; the contracts' registry when not given (tests pass their own). */
  readonly userDataDefinitions?: readonly UserDataDefinition[];
  readonly jobs: JobRepository;
  readonly plans: PlanStore;
  readonly pool: WorkerPool;
  readonly events: EventPublisher;
  readonly limits: CoreLimits;
  readonly plugins: PluginDependencies;
  /** How the application restarts (brief 8.4); without it restarting is `UNSUPPORTED`. */
  readonly lifecycle?: ApplicationLifecycle;
}

/** Plugin ports and what this fdash offers plugins (brief 8, ADR-0020). */
export interface PluginDependencies {
  readonly discovery: PluginDiscovery;
  readonly state: PluginStateRepository;
  readonly hosts: PluginHostPool;
  readonly offer: PluginHostOffer;
  readonly limits: PluginHostLimits;
  /** Files of plugin pages (brief 8.7). */
  readonly assets: PluginAssetReader;
  /** Signs capability URLs for file content that plugin pages read (C-33). */
  readonly urlSigner: UrlSigner;
  /** Installs, upgrades and removes packages (brief 8.4); without it plugins are fixed. */
  readonly packages?: PluginPackageManager;
  /** Plugin key-value data, deleted with a removal that asks for it. */
  readonly kv?: Pick<PluginKvStore, "deletePlugin">;
  /** Plugin settings the owner edits (brief 8.8); without it the settings routes are `UNSUPPORTED`. */
  readonly settings?: PluginSettingsRepository;
  /** Renditions made by plugins (ADR-0034); without it nothing is kept between requests. */
  readonly renditionCache?: RenditionCache;
  /** Input size cap for renditions; the domain's defaults when not given. */
  readonly renditionLimits?: RenditionLimits;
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
  /** Loaded by the composition root before serving (`plugins.load()`). */
  readonly plugins: PluginManager;
  /** Plugin host lifecycle; the composition root runs `sweepIdle` periodically and `stopAll` at exit. */
  readonly pluginHosts: PluginHostCoordinator;
  /**
   * Configured and mounted roots: the transport reports the mounts each client's tabs use
   * (`setClientMounts`); the composition root closes idle mounts with `sweep` periodically.
   */
  readonly mounts: RootResolver;
  /** The declared per-user data keys the store serves; the transport checks values with them. */
  readonly userDataDefinitions: readonly UserDataDefinition[];
  /** The controlled restart (brief 8.4); absent without a lifecycle. */
  readonly restart?: RestartCoordinator;
  /** Limits a client checks before it asks (`GET /me`): a larger upload is refused (m6-plan item 10). */
  readonly limits: { readonly maxUploadBytes: number };
}

/**
 * Wires use cases from ports. Transport-agnostic and cheap: no scanning, no plugin activation and no
 * network calls happen here (brief 14, startup constraint). Job recovery starts with
 * `core.coordinator.start()`, plugin discovery with `core.plugins.load()`.
 */
export function createCore(deps: CoreDependencies): Core {
  const { maxWriteFileBytes, maxUploadBytes, jobRetentionMs, draftExpiryMs, ...jobLimits } = deps.limits;
  const userDataDefinitions = deps.userDataDefinitions ?? USER_DATA_DEFINITIONS;
  const plugins = new PluginManager({
    discovery: deps.plugins.discovery,
    state: deps.plugins.state,
    events: deps.events,
    logger: deps.logger,
    offer: deps.plugins.offer,
    ...(deps.plugins.packages === undefined ? {} : { packages: deps.plugins.packages }),
    ...(deps.plugins.kv === undefined ? {} : { kv: deps.plugins.kv }),
  });
  const pluginHosts: PluginHostCoordinator = new PluginHostCoordinator({
    pool: deps.plugins.hosts,
    // An auto-disable or a handshake failure stops the plugin's work like a disable (M5-6).
    plugins: stoppingPluginDirectory(
      plugins,
      (): PluginShutdownDeps => ({
        jobs: deps.jobs,
        scheduler: coordinator,
        pluginHosts,
        resolver,
        events: deps.events,
        downloads: coordinator.downloads,
      }),
      deps.logger,
    ),
    clock: deps.clock,
    logger: deps.logger,
    offer: deps.plugins.offer,
    limits: deps.plugins.limits,
  });
  const factory = new PluginMountFactory({
    plugins,
    hosts: pluginHosts,
    roots: deps.roots,
    caller: OWNER_IDENTITY,
    onSourceChanged: async (root) => {
      const roots = await resolver.close(root);
      if (roots.length > 0) deps.events.publish({ type: "mounts.closed", roots, reason: "sourceChanged" });
    },
  });
  const resolver = new RootResolver({
    registry: deps.roots,
    factory,
    clock: deps.clock,
    idleGraceMs: MOUNT_IDLE_GRACE_MS,
  });
  const coordinator = new JobCoordinator({
    jobs: deps.jobs,
    pool: deps.pool,
    events: deps.events,
    clock: deps.clock,
    logger: deps.logger,
    limits: jobLimits,
    pluginTasks: new PluginTasks({
      plugins,
      roots: deps.roots,
      jobs: deps.jobs,
      resolver,
      access: deps.access,
      plans: deps.plans,
      ids: deps.ids,
      limits: { maxWriteFileBytes, maxUploadBytes },
    }),
  });
  const restart =
    deps.lifecycle === undefined
      ? undefined
      : new RestartCoordinator({
          jobs: coordinator,
          lifecycle: deps.lifecycle,
          events: deps.events,
          clock: deps.clock,
          logger: deps.logger,
          pendingChanges: () => plugins.hasPendingChanges(),
        });
  return {
    limits: { maxUploadBytes },
    plugins,
    pluginHosts,
    ...(restart === undefined ? {} : { restart }),
    mounts: resolver,
    userDataDefinitions,
    identity: deps.identity,
    logger: deps.logger,
    coordinator,
    maintenance: new Maintenance({
      plans: deps.plans,
      jobs: deps.jobs,
      scheduler: coordinator,
      uploads: coordinator.uploads,
      downloads: coordinator.downloads,
      clock: deps.clock,
      logger: deps.logger,
      jobRetentionMs,
      draftExpiryMs,
    }),
    useCases: createUseCases({
      roots: deps.roots,
      resolver,
      access: deps.access,
      settings: deps.settings,
      userData: deps.userData,
      userDataKeys: userDataDefinitions.map(({ key, shape, limits }) =>
        limits.maxItems === undefined ? { key, shape } : { key, shape, maxItems: limits.maxItems },
      ),
      events: deps.events,
      jobs: deps.jobs,
      plans: deps.plans,
      scheduler: coordinator,
      uploads: coordinator.uploads,
      downloads: coordinator.downloads,
      ids: deps.ids,
      clock: deps.clock,
      limits: { maxWriteFileBytes, maxUploadBytes },
      plugins,
      ...(deps.plugins.packages === undefined ? {} : { packages: deps.plugins.packages }),
      pluginHosts,
      ...(restart === undefined ? {} : { restart }),
      pluginAssets: deps.plugins.assets,
      urlSigner: deps.plugins.urlSigner,
      ...(deps.plugins.settings === undefined ? {} : { pluginSettings: deps.plugins.settings }),
      ...(deps.plugins.renditionCache === undefined ? {} : { renditionCache: deps.plugins.renditionCache }),
      ...(deps.plugins.renditionLimits === undefined
        ? {}
        : { renditionLimits: deps.plugins.renditionLimits }),
      logger: deps.logger,
    }),
  };
}
