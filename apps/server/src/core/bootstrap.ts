import {
  type AccessPolicy,
  type Clock,
  createUseCases,
  type IdentityProvider,
  type Logger,
  type RootRegistry,
  RootResolver,
  type UseCases,
  type UserSettingsRepository,
} from "@fdash/application";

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
  readonly settings: UserSettingsRepository;
}

/** How long a mounted archive nobody uses stays open (brief 5.3). */
const MOUNT_IDLE_GRACE_MS = 60_000;

/** The wired core: use cases plus the ports a transport needs directly. */
export interface Core {
  readonly identity: IdentityProvider;
  readonly logger: Logger;
  readonly useCases: UseCases;
}

/**
 * Wires use cases from ports. Transport-agnostic and cheap: no scanning, no plugin activation and no
 * network calls happen here (brief 14, startup constraint).
 */
export function createCore(deps: CoreDependencies): Core {
  return {
    identity: deps.identity,
    logger: deps.logger,
    useCases: createUseCases({
      roots: deps.roots,
      resolver: new RootResolver({
        registry: deps.roots,
        clock: deps.clock,
        idleGraceMs: MOUNT_IDLE_GRACE_MS,
      }),
      access: deps.access,
      settings: deps.settings,
    }),
  };
}
