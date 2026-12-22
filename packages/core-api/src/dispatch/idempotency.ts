import type { IdempotencyCache } from "@fdash-app/application";
import { IDEMPOTENCY_KEY_PATTERN, type RouteContract } from "@fdash-app/contracts";
import { type DomainError, domainError, type Result, type UserIdentity } from "@fdash-app/domain";

/** The key of a request that has one, or a validation error for a key that is not one. */
export function readIdempotencyKey(given: unknown): Result<string | undefined, DomainError> {
  if (given === undefined) return { ok: true, value: undefined };
  return typeof given === "string" && IDEMPOTENCY_KEY_PATTERN.test(given)
    ? { ok: true, value: given }
    : { ok: false, error: domainError("VALIDATION_ERROR", "Invalid idempotency key") };
}

/** Keys are remembered per user and route (B3): one user's key never answers another's request. */
export function idempotencyScope(identity: UserIdentity | undefined, contract: RouteContract): string {
  return `${identity?.id ?? ""} ${contract.method} ${contract.path}`;
}

/**
 * Runs `work` at most once per idempotency key (B3, ADR-0017): a repeat with the same key, user,
 * route and request gets the original outcome; without a key the work simply runs.
 */
export async function runIdempotent<T>(
  cache: IdempotencyCache<unknown>,
  scope: { readonly identity: UserIdentity | undefined; readonly contract: RouteContract },
  key: unknown,
  fingerprint: string,
  work: () => Promise<Result<T, DomainError>>,
): Promise<Result<T, DomainError>> {
  const checked = readIdempotencyKey(key);
  if (!checked.ok) return checked;
  if (checked.value === undefined) return work();
  const result = await cache.run(
    idempotencyScope(scope.identity, scope.contract),
    checked.value,
    fingerprint,
    work,
  );
  return (result.ok ? result.value : result) as Result<T, DomainError>;
}
