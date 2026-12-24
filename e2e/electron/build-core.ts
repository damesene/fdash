import { resolve } from "node:path";
import { buildDebug } from "../../tooling/rust/cargo.mjs";

/** The app from the repository runs cargo's debug build of the core; a packaged app has its own. */
// biome-ignore lint/style/noDefaultExport: Playwright takes the default export of a global setup.
export default async function buildCore(): Promise<void> {
  // biome-ignore lint/style/noProcessEnv: the choices of the app under test (docs/testing.md "Desktop app").
  const { FDASH_DESKTOP_EXECUTABLE, FDASH_DESKTOP_CORE, FDASH_DESKTOP_CORE_EXECUTABLE } = process.env;
  if (FDASH_DESKTOP_EXECUTABLE || FDASH_DESKTOP_CORE_EXECUTABLE || FDASH_DESKTOP_CORE === "node") return;
  if (!(await buildDebug(resolve(".")))) throw new Error("The Rust core was not built");
}
