/**
 * How to start the pnpm that runs this script, without a shell: `[executable, ...leading args]`.
 * On Windows `pnpm` on the PATH is a `.cmd` shim that `spawn` cannot start, so the program behind
 * it is taken from `npm_execpath`, which pnpm sets for every script.
 * @returns {[string, ...string[]]}
 */
export function pnpmCommand() {
  // biome-ignore lint/suspicious/noUndeclaredEnvVars: which pnpm runs the script never changes a cached result.
  const program = process.env.npm_execpath;
  if (process.platform !== "win32" || program === undefined) return ["pnpm"];
  return /\.[cm]?js$/.test(program) ? [process.execPath, program] : [program];
}
