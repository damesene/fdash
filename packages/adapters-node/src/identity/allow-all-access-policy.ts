import type { AccessPolicy } from "@fdash/application";
import { type DomainError, ok, type Result } from "@fdash/domain";

/**
 * The v1 policy (A3): the single user may do everything. fdash runs behind a protecting reverse
 * proxy; per-user rights on roots replace this adapter later without touching use cases.
 */
export class AllowAllAccessPolicy implements AccessPolicy {
  async check(): Promise<Result<void, DomainError>> {
    return ok();
  }
}
