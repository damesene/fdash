import { z } from "zod";
import { RestartRequestSchema, RestartStateSchema } from "../system.ts";
import { fileRoutes } from "./file-routes.ts";
import { jobRoutes } from "./job-routes.ts";
import type { RouteContract } from "./route.ts";
import { userRoutes } from "./user-routes.ts";

export const HealthResponseSchema = z.object({ status: z.literal("ok"), version: z.string() });

/**
 * Every HTTP endpoint used by milestones M1 to M4 (brief section 9), plus the restart endpoints;
 * user, file and job endpoints are listed in their own modules. Plugin endpoints are added in M5
 * (drafts in `plugins/`). Server and web client both import this table: there is no code generation.
 */
export const routes = {
  health: {
    method: "GET",
    path: "/health",
    response: HealthResponseSchema,
    mutating: false,
    identity: "none",
  },

  ...userRoutes,
  ...fileRoutes,
  ...jobRoutes,

  getRestartState: { method: "GET", path: "/system/restart", response: RestartStateSchema, mutating: false },
  requestRestart: {
    method: "POST",
    path: "/system/restart",
    body: RestartRequestSchema,
    response: RestartStateSchema,
    mutating: true,
  },
  cancelRestart: { method: "DELETE", path: "/system/restart", response: RestartStateSchema, mutating: true },
} as const satisfies Record<string, RouteContract>;

export type Routes = typeof routes;
export type RouteName = keyof Routes;
