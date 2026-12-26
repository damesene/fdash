import { SettingsSetQuery } from "../device-kind.ts";
import { MeResponseSchema, UserSettingsPatchSchema, UserSettingsResponseSchema } from "../settings.ts";
import type { RouteContract } from "./route.ts";

/** The user and their settings (part of `routes`; features' data: `userDataRoutes`). */
export const userRoutes = {
  me: { method: "GET", path: "/me", response: MeResponseSchema, mutating: false },
  getSettings: { method: "GET", path: "/me/settings", response: UserSettingsResponseSchema, mutating: false },
  updateSettings: {
    method: "PATCH",
    path: "/me/settings",
    query: SettingsSetQuery,
    body: UserSettingsPatchSchema,
    response: UserSettingsResponseSchema,
    mutating: true,
    revision: "required",
  },
} as const satisfies Record<string, RouteContract>;
