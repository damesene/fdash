import { type DomainError, domainError, err, ok, type Result } from "@fdash-app/domain";
import type { AccessAction, AccessPolicy, AccessResource } from "../ports/access-policy.ts";

/** Records every check and answers with a fixed decision (allow everything or deny everything). */
export class FixedAccessPolicy implements AccessPolicy {
  readonly checks: { readonly action: AccessAction; readonly resource: AccessResource }[] = [];
  readonly #allow: boolean;

  constructor(decision: "allow" | "deny") {
    this.#allow = decision === "allow";
  }

  async check(
    _identity: unknown,
    action: AccessAction,
    resource: AccessResource,
  ): Promise<Result<void, DomainError>> {
    this.checks.push({ action, resource });
    return this.#allow ? ok() : err(domainError("PERMISSION_DENIED", "Not allowed"));
  }
}
