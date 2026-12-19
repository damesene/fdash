import type { UserId } from "./ids.ts";

/** Who performs a request. Every user-owned record carries the `id` of its owner. */
export interface UserIdentity {
  readonly id: UserId;
  readonly displayName: string;
}

/** The single built-in user of v1. */
export const OWNER_USER_ID = "owner" as UserId;

export const OWNER_IDENTITY: UserIdentity = { id: OWNER_USER_ID, displayName: "Owner" };
