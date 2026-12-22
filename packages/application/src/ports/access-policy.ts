import type { DomainError, JobId, PlanId, Result, RootId, UserId, VfsPath } from "@fdash-app/domain";

/**
 * What a user wants to do (A3). Coarse on purpose: per-path rules, roles and sharing can refine
 * the resource later without new actions.
 */
export type AccessAction = "read" | "write" | "control" | "manage";

/**
 * What the action is applied to. A path inside a mounted archive names its configured root
 * (`path.rootId`), so per-root rules cover archives too.
 */
export type AccessResource =
  | { readonly kind: "root"; readonly rootId: RootId }
  | { readonly kind: "path"; readonly path: VfsPath }
  | { readonly kind: "job"; readonly jobId: JobId; readonly ownerId: UserId }
  /** A pending plan (before it becomes a job); only its owner sees it. */
  | { readonly kind: "plan"; readonly planId: PlanId; readonly ownerId: UserId }
  | { readonly kind: "plugin"; readonly pluginId: string }
  /** A user's own data: personal settings, saved tab sets and the per-user data store. */
  | { readonly kind: "settings"; readonly ownerId: UserId }
  | { readonly kind: "system" };

/**
 * Decides whether an identity may act on a resource (A3, ADR-0016). Every use case calls it before
 * touching files, jobs, plugins or settings; a test with a deny-all policy proves none skips it.
 * v1 allows everything (`AllowAllAccessPolicy`); users with rights on roots plug in here.
 *
 * Errors: `PERMISSION_DENIED` (the message may be shown to the user; it never names resources the
 * user cannot see).
 */
export interface AccessPolicy {
  check(
    identity: { readonly id: UserId },
    action: AccessAction,
    resource: AccessResource,
  ): Promise<Result<void, DomainError>>;
}
