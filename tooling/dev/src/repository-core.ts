import { join } from "node:path";
import { debugExecutable } from "../../rust/cargo.mjs";

/** The cores there are. The Node core stays selectable until it is removed (docs/progress/remove-node-core.md). */
export type CoreKind = "rust" | "node";

/** The core every tool takes unless it is told otherwise. */
export const DEFAULT_CORE: CoreKind = "rust";

/** The core that `source` (a variable or an option) names, the default one when it names none. */
export function coreKind(source: string, value: string | undefined): CoreKind {
  if (value === undefined || value === "") return DEFAULT_CORE;
  if (value === "rust" || value === "node") return value;
  throw new Error(`${source} must be rust or node, got '${value}'`);
}

export interface ServerStart {
  readonly command: readonly [string, ...string[]];
  /** What this server must know besides the deployment variables. */
  readonly env: Readonly<Record<string, string>>;
}

/**
 * The server of the repository `repo`: the Rust core's executable (cargo's debug build unless `executable`
 * names one), which finds the plugins and their host by these variables, or the Node core from its sources.
 * Both run the built plugin host.
 */
export function repositoryServer(
  kind: CoreKind,
  repo: string,
  executable = debugExecutable(repo),
): ServerStart {
  if (kind === "rust")
    return { command: [executable], env: { FDASH_APP_DIR: repo, FDASH_NODE: process.execPath } };
  const main = join(repo, "apps/server/src/main.ts");
  return { command: [process.execPath, "--conditions=@fdash-app/source", main], env: {} };
}
