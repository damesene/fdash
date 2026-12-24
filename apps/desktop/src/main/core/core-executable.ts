import { join } from "node:path";

export interface CoreExecutableInputs {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly packaged: boolean;
  readonly appDir: string;
  readonly platform: NodeJS.Platform;
}

/**
 * The executable of the core (ADR-0041). A packaged app runs none from outside its application folder. In
 * development it is cargo's debug build or the one `FDASH_DESKTOP_CORE_EXECUTABLE` names.
 */
export function coreExecutable({ env, packaged, appDir, platform }: CoreExecutableInputs): string {
  const name = platform === "win32" ? "fdash-server.exe" : "fdash-server";
  if (packaged) return join(appDir, name);
  return env.FDASH_DESKTOP_CORE_EXECUTABLE ?? join(appDir, "rust", "target", "debug", name);
}
