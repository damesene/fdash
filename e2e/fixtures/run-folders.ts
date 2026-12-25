import { resolve } from "node:path";

/**
 * The server's port; `FDASH_E2E_PORT` moves it when 18081 is taken (another checkout, a preview) or
 * several parts of the suite run side by side (`pnpm test:e2e:parallel`).
 */
// biome-ignore lint/style/noProcessEnv: the Playwright config and its workers read the port from here.
export const E2E_PORT = Number(process.env.FDASH_E2E_PORT ?? 18081);

/**
 * The plugin repository the server knows, instead of the one of fdash: a file on this machine, which specs of plugin
 * repositories serve themselves and which nobody serves otherwise. No spec asks a server on the internet.
 */
export const PLUGIN_REPOSITORY = `http://127.0.0.1:${E2E_PORT + 10_000}/fdash-plugins.json`;

/** Everything one run writes, by port, so runs side by side never share a file. */
const RUN = resolve(".test-tmp/e2e", String(E2E_PORT));

/** The browsing specs' fixed tree (roots `media` and `archive`). */
export const SMOKE_ROOT = resolve(RUN, "root");
/** The writable root of the job flows (`work`); each spec of them resets its contents. */
export const WORK_ROOT = resolve(RUN, "work");
/** Configuration folder: user settings are stored here and wiped before every run. */
export const CONFIG_DIR = resolve(RUN, "config");
/** Files "on the user's computer", outside every root. */
export const COMPUTER = resolve(RUN, "computer");
