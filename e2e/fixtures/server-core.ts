import { resolve } from "node:path";
import { type CoreKind, coreKind, repositoryServer } from "../../tooling/dev/src/repository-core.ts";

/**
 * Which core the specs run against: the Rust server with the Rust worker, or with `FDASH_E2E_CORE=node` the
 * Node core. The specs do not know which one it is.
 */
// biome-ignore lint/style/noProcessEnv: the Playwright config and the parallel run read the choice from here.
const core = coreKind("FDASH_E2E_CORE", process.env.FDASH_E2E_CORE);

/** What is built besides `pnpm build:e2e`, if anything. */
const BUILDS: Readonly<Record<CoreKind, string | undefined>> = {
  node: undefined,
  rust: "node tooling/rust/cargo.mjs",
};
const { command, env } = repositoryServer(core, resolve("."));

export const SERVER_CORE = {
  build: BUILDS[core],
  /** The command of the server as a shell takes it. */
  command: command.map((part) => `"${part}"`).join(" "),
  /** What this server must know besides the deployment variables. */
  env,
};
