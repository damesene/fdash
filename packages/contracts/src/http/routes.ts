import { z } from "zod";
import { RestartRequestSchema, RestartStateSchema } from "../system.ts";
import { userDataRoutes } from "../user-data/user-data-routes.ts";
import { fileRoutes } from "./file-routes.ts";
import { jobRoutes } from "./job-routes.ts";
import { pluginRepositoryRoutes } from "./plugin-repository-routes.ts";
import { pluginRoutes } from "./plugin-routes.ts";
import { renditionRoutes } from "./rendition-routes.ts";
import type { RouteContract } from "./route.ts";
import { textRoutes } from "./text-routes.ts";
import { userRoutes } from "./user-routes.ts";

export const HealthResponseSchema = z.object({ status: z.literal("ok"), version: z.string() });

/**
 * Every HTTP endpoint (brief section 9); user, file, job and plugin endpoints are listed in their
 * own modules. Server and web client both import this table: there is no code generation.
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
  ...userDataRoutes,
  ...fileRoutes,
  ...jobRoutes,
  ...pluginRoutes,
  ...pluginRepositoryRoutes,
  ...renditionRoutes,
  ...textRoutes,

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

/** Routes whose body is raw bytes (F-19): transports stream them around the JSON path. */
export type StreamRouteName = {
  [N in RouteName]: Routes[N] extends { readonly streaming: "request" | "response" } ? N : never;
}[RouteName];

/** Routes with JSON (or no) bodies. */
export type JsonRouteName = Exclude<RouteName, StreamRouteName>;
