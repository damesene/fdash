/**
 * Plugin repositories (ADR-0031, ADR-0047, ADR-0056): their index, what the process that reads them says, and how the
 * API answers them. The core's part is `rust/modules/plugin-repositories/`.
 */
export * from "./plugin-index.ts";
export * from "./plugin-repository-dto.ts";
export { pluginRepositoryRoutes } from "./plugin-repository-routes.ts";
export * from "./repository-protocol.ts";
