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
 * The Node core, unless `FDASH_DESKTOP_CORE=rust` asks for the Rust core, so that both can be compared
 * (ADR-0041). The one place that chooses. A packaged app has the executable in its application folder; in
 * development it is cargo's debug build or the one `FDASH_DESKTOP_CORE_EXECUTABLE` names.
 */
export function chooseCore({ env, packaged, appDir, platform }: CoreChoiceInputs): CoreChoice {
  const wanted = env.FDASH_DESKTOP_CORE ?? "node";
  if (wanted === "node") return { kind: "node" };
  if (wanted !== "rust") throw new Error(`FDASH_DESKTOP_CORE must be node or rust, not ${wanted}`);
  const name = platform === "win32" ? "fdash-server.exe" : "fdash-server";
  if (packaged) return { kind: "rust", executable: join(appDir, name) };
  const built = join(appDir, "rust", "target", "debug", name);
  return { kind: "rust", executable: env.FDASH_DESKTOP_CORE_EXECUTABLE ?? built };
}
