import { debugExecutable } from "../../rust/cargo.mjs";

export interface ServerStart {
  readonly command: readonly [string, ...string[]];
  /** What this server must know besides the deployment variables. */
  readonly env: Readonly<Record<string, string>>;
}

/**
 * The server of the repository `repo`: cargo's debug build unless `executable` names another one. It finds
 * the built plugins and their host by these variables.
 */
export const repositoryServer = (repo: string, executable = debugExecutable(repo)): ServerStart => ({
  command: [executable],
  env: { FDASH_APP_DIR: repo, FDASH_NODE: process.execPath },
});
