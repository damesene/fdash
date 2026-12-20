import type { DomainError, Result } from "@fdash/domain";
import type { PluginState } from "../plugins.ts";

/** Global plugin state (enabled, crash count, disabled reason, installed version). Draft for M5. */
export interface PluginStateRepository {
  list(): Promise<Result<readonly PluginState[], DomainError>>;
  save(state: PluginState): Promise<Result<void, DomainError>>;
  delete(id: string): Promise<Result<void, DomainError>>;
}
