/**
 * Variables every Windows process needs whatever it runs: Winsock, the random number generator and
 * the loader find system libraries through `SystemRoot` and `windir`, and Node falls back to
 * `TEMP`. Node starts without them only half-working (ADR-0002 follow-up, docs/progress/
 * windows-support.md W1). They describe the OS installation, never the user or a secret.
 */
const WINDOWS_SYSTEM_VARIABLES = ["SystemRoot", "SystemDrive", "windir", "TEMP", "TMP"] as const;

/**
 * The environment of a child process: exactly the spec's variables (nothing is inherited, so no
 * secret of the parent leaks into a worker or a plugin), plus on Windows the system variables of
 * {@link WINDOWS_SYSTEM_VARIABLES} taken from `systemEnv` (the parent's environment), matched
 * case-insensitively as Windows does. The spec's own variables win.
 */
export function childEnvironment(
  specEnv: Readonly<Record<string, string>> | undefined,
  platform: NodeJS.Platform,
  systemEnv: Readonly<Record<string, string | undefined>>,
): Record<string, string> {
  const env: Record<string, string> = {};
  if (platform === "win32") {
    const keys = Object.keys(systemEnv);
    for (const name of WINDOWS_SYSTEM_VARIABLES) {
      const key = keys.find((candidate) => candidate.toUpperCase() === name.toUpperCase());
      const value = key === undefined ? undefined : systemEnv[key];
      if (value !== undefined) env[name] = value;
    }
  }
  return { ...env, ...specEnv };
}

/**
 * The parent's environment, read only for {@link childEnvironment}'s Windows system variables.
 * Composition roots pass configuration explicitly; this is the one adapter that must see the OS's
 * own variables, because every launcher needs them and they are not configuration.
 */
export function parentEnvironment(): Readonly<Record<string, string | undefined>> {
  // biome-ignore lint/style/noProcessEnv: the OS's system variables a Windows child needs (W1), nothing else is read.
  return process.env;
}
