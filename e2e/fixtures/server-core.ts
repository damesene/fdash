import { resolve } from "node:path";

/**
 * Which core the specs run against: `FDASH_E2E_CORE=rust` takes the Rust server with the Rust worker,
 * otherwise it is the Node core. The specs do not know which one it is.
 */
// biome-ignore lint/style/noProcessEnv: the Playwright config and the parallel run read the choice from here.
const core = process.env.FDASH_E2E_CORE ?? "node";
if (core !== "node" && core !== "rust") throw new Error(`FDASH_E2E_CORE must be node or rust, got '${core}'`);

interface ServerCore {
  /** What is built besides `pnpm build:e2e`, if anything. */
  readonly build: string | undefined;
  /** The command of the server. */
  readonly command: string;
  /** What this server must know besides the deployment variables. */
  readonly env: Readonly<Record<string, string>>;
}

const executable = resolve(
  "rust/target/debug",
  process.platform === "win32" ? "fdash-server.exe" : "fdash-server",
);

const CORES: Readonly<Record<typeof core, ServerCore>> = {
  // From source; its workers and plugin processes run the built entries.
  node: {
    build: undefined,
    command: "node --conditions=@fdash-app/source apps/server/src/main.ts",
    env: {},
  },
  // The executable stands in cargo's folder, the plugins and their host in the repository.
  rust: {
    build: "cargo build --locked --package fdash-server --manifest-path rust/Cargo.toml",
    command: `"${executable}"`,
    env: { FDASH_APP_DIR: resolve("."), FDASH_NODE: process.execPath },
  },
};

export const SERVER_CORE: ServerCore = CORES[core];
