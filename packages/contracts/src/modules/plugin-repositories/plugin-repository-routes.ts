import type { RouteContract } from "../../http/route.ts";
import { StagedPluginSchema } from "../../plugins/plugin-dto.ts";
import {
  DownloadPluginRequestSchema,
  ListPluginRepositoriesResponseSchema,
  PluginRepositoryParams,
  PluginRepositorySchema,
  RefreshPluginRepositoryRequestSchema,
} from "./plugin-repository-dto.ts";

/**
 * Plugin repositories (ADR-0047, API 6.2; part of `routes`). Only `refreshPluginRepository` and
 * `downloadPlugin` go to the network, and only because the user asked.
 */
export const pluginRepositoryRoutes = {
  /** The repositories with what was read of them last. Asks nobody. */
  listPluginRepositories: {
    method: "GET",
    path: "/plugin-repositories",
    response: ListPluginRepositoriesResponseSchema,
    mutating: false,
  },
  /**
   * Reads the index again and answers the repository as it is then. A repository that cannot be read is no
   * error of the request: the answer has its `problem` and what was read before.
   */
  refreshPluginRepository: {
    method: "POST",
    path: "/plugin-repositories/:id/refresh",
    params: PluginRepositoryParams,
    body: RefreshPluginRepositoryRequestSchema,
    response: PluginRepositorySchema,
    mutating: true,
  },
  /**
   * Downloads one version, compares its size and checksum with the index and stages it like an upload
   * (`installPlugin`): the answer says what the package itself asks for, and nothing is installed until
   * `confirmPluginInstall`. `NOT_FOUND` for a version the index does not offer, `CONFLICT` for one that does not
   * fit; a failed download has `details.problem` (`RepositoryProblemSchema`).
   */
  downloadPlugin: {
    method: "POST",
    path: "/plugin-repositories/:id/packages",
    params: PluginRepositoryParams,
    body: DownloadPluginRequestSchema,
    response: StagedPluginSchema,
    mutating: true,
  },
} as const satisfies Record<string, RouteContract>;
