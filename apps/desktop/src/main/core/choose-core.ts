import { join } from "node:path";

export interface CoreChoiceInputs {
  readonly env: Readonly<Record<string, string | undefined>>;
  /** The core a packaged app was built with; undefined in development. */
  readonly packagedCore: string | undefined;
  readonly appDir: string;
  readonly platform: NodeJS.Platform;
}

/** The core the app runs. `executable` is that of the native one. */
export type CoreChoice = { readonly kind: "node" } | { readonly kind: "rust"; readonly executable: string };

/**
 * The one place that chooses the core (ADR-0041). A packaged app has one core, chosen when it was packaged, and
 * runs no executable from outside its application folder. In development it is the Node core, unless
 * `FDASH_DESKTOP_CORE=rust` asks for the Rust core: cargo's debug build, or the one
 * `FDASH_DESKTOP_CORE_EXECUTABLE` names.
 */
export function chooseCore({ env, packagedCore, appDir, platform }: CoreChoiceInputs): CoreChoice {
  const asked = env.FDASH_DESKTOP_CORE;
  if (packagedCore !== undefined && asked !== undefined && asked !== packagedCore) {
    throw new Error(
      `FDASH_DESKTOP_CORE asks for the ${asked} core, but this app has the ${packagedCore} core`,
    );
  }
  const wanted = packagedCore ?? asked ?? "node";
  if (wanted === "node") return { kind: "node" };
  if (wanted !== "rust") throw new Error(`The core must be node or rust, not ${wanted}`);
  const name = platform === "win32" ? "fdash-server.exe" : "fdash-server";
  if (packagedCore !== undefined) return { kind: "rust", executable: join(appDir, name) };
  const built = join(appDir, "rust", "target", "debug", name);
  return { kind: "rust", executable: env.FDASH_DESKTOP_CORE_EXECUTABLE ?? built };
}
