import { resolve } from "node:path";
import { repositoryServer } from "../../tooling/dev/src/repository-core.ts";

const { command, env } = repositoryServer(resolve("."));

/** The server the specs run against. */
export const SERVER_CORE = {
  /** What is built besides `pnpm build:e2e`. */
  build: "node tooling/rust/cargo.mjs",
  /** The command of the server as a shell takes it. */
  command: command.map((part) => `"${part}"`).join(" "),
  /** What this server must know besides the deployment variables. */
  env,
};
