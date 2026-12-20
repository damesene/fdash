import { z } from "zod";
import {
  BookmarksResponseSchema,
  SaveBookmarksRequestSchema,
  SaveTabSetRequestSchema,
  TabSetSchema,
  UserSchema,
  UserSettingsPatchSchema,
  UserSettingsResponseSchema,
} from "../settings.ts";
import { IdParams, type RouteContract } from "./route.ts";

/** The user and their data: settings, saved tab sets and bookmarks (part of `routes`). */
export const userRoutes = {
  me: { method: "GET", path: "/me", response: UserSchema, mutating: false },
  getSettings: { method: "GET", path: "/me/settings", response: UserSettingsResponseSchema, mutating: false },
  updateSettings: {
    method: "PATCH",
    path: "/me/settings",
    body: UserSettingsPatchSchema,
    response: UserSettingsResponseSchema,
    mutating: true,
    revision: "required",
  },
  listTabSets: {
    method: "GET",
    path: "/me/tab-sets",
    response: z.object({ tabSets: z.array(TabSetSchema) }),
    mutating: false,
  },
  saveTabSet: {
    method: "PUT",
    path: "/me/tab-sets/:id",
    params: IdParams,
    body: SaveTabSetRequestSchema,
    response: TabSetSchema,
    mutating: true,
    revision: "optional",
  },
  deleteTabSet: {
    method: "DELETE",
    path: "/me/tab-sets/:id",
    params: IdParams,
    response: null,
    mutating: true,
    revision: "required",
  },
  getBookmarks: {
    method: "GET",
    path: "/me/bookmarks",
    response: BookmarksResponseSchema,
    mutating: false,
  },
  saveBookmarks: {
    method: "PUT",
    path: "/me/bookmarks",
    body: SaveBookmarksRequestSchema,
    response: BookmarksResponseSchema,
    mutating: true,
    revision: "required",
  },
} as const satisfies Record<string, RouteContract>;
