/** Calls back when the process should end; `fromTerminal` tells a key or a closed window from a request. */
export function onStopSignals(stop: (fromTerminal: boolean) => void): void {
  for (const signal of ["SIGINT", "SIGHUP", "SIGBREAK"] as const) process.on(signal, () => stop(true));
  process.on("SIGTERM", () => stop(false));
}
