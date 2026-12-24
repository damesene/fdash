import { join } from "node:path";

export interface CoreChoiceInputs {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly packaged: boolean;
  readonly appDir: string;
  readonly platform: NodeJS.Platform;
}

/** The core the app runs. `executable` is that of the native one. */
export type CoreChoice = { readonly kind: "node" } | { readonly kind: "rust"; readonly executable: string };

/**
 * The one place that chooses the core (ADR-0041). A packaged app has the Rust core alone and
 * runs no executable from outside its application folder. In development it is the Rust core too,
 * cargo's debug build or the one `FDASH_DESKTOP_CORE_EXECUTABLE` names, unless `FDASH_DESKTOP_CORE=node` asks for
 * the Node core.
 */
export function chooseCore({ env, packaged, appDir, platform }: CoreChoiceInputs): CoreChoice {
  const wanted = env.FDASH_DESKTOP_CORE ?? "rust";
  if (packaged && wanted !== "rust") {
    throw new Error(`FDASH_DESKTOP_CORE asks for the ${wanted} core, but this app has the Rust core`);
  }
  if (wanted === "node") return { kind: "node" };
  if (wanted !== "rust") throw new Error(`The core must be node or rust, not ${wanted}`);
  const name = platform === "win32" ? "fdash-server.exe" : "fdash-server";
  if (packaged) return { kind: "rust", executable: join(appDir, name) };
  const built = join(appDir, "rust", "target", "debug", name);
  return { kind: "rust", executable: env.FDASH_DESKTOP_CORE_EXECUTABLE ?? built };
}
