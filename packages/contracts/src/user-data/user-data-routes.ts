import type { RouteContract } from "../http/route.ts";
import {
  SaveUserDataRequestSchema,
  UserDataItemParams,
  UserDataItemSchema,
  UserDataKeyParams,
  UserDataResponseSchema,
  UserDocumentResponseSchema,
} from "./user-data-wire.ts";

/**
 * The generic per-user data store (ADR-0032): one set of routes for every key a feature declares
 * (`defineUserData`). Unknown keys are `NOT_FOUND`, a document route on a collection key (or the
 * other way round) is `VALIDATION_ERROR`. Changes follow ADR-0019 (revisions in `If-Match`).
 */
export const userDataRoutes = {
  getUserData: {
    method: "GET",
    path: "/me/data/:key",
    params: UserDataKeyParams,
    response: UserDataResponseSchema,
    mutating: false,
  },
  saveUserDocument: {
    method: "PUT",
    path: "/me/data/:key",
    params: UserDataKeyParams,
    body: SaveUserDataRequestSchema,
    response: UserDocumentResponseSchema,
    mutating: true,
    revision: "required",
  },
  saveUserDataItem: {
    method: "PUT",
    path: "/me/data/:key/:id",
    params: UserDataItemParams,
    body: SaveUserDataRequestSchema,
    response: UserDataItemSchema,
    mutating: true,
    revision: "optional",
  },
  deleteUserDataItem: {
    method: "DELETE",
    path: "/me/data/:key/:id",
    params: UserDataItemParams,
    response: null,
    mutating: true,
    revision: "required",
  },
} as const satisfies Record<string, RouteContract>;
