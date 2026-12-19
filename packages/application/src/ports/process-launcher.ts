/**
 * Sandbox restrictions for a launched process, enforced with the Node.js permission model where the
 * platform supports it. Locations are opaque strings chosen by the adapter that builds the spec.
 */
export interface ProcessPermissions {
  readonly fsRead: readonly string[];
  readonly fsWrite: readonly string[];
  readonly allowNetwork: boolean;
  readonly allowChildProcess: boolean;
  readonly allowWorkers: boolean;
}

export interface ProcessSpec {
  /** Entry module to run, as understood by the launcher (an opaque location for the core). */
  readonly entry: string;
  readonly args?: readonly string[];
  /** Extra runtime flags (for example a resolution condition in development). */
  readonly runtimeArgs?: readonly string[];
  /** Environment of the child. The parent's environment is not inherited unless passed. */
  readonly env?: Readonly<Record<string, string>>;
  readonly permissions?: ProcessPermissions;
}

export type ExitListener = (exitCode: number | null, signal: string | null) => void;

/** A child process with a message channel, running in its own process group. */
export interface ManagedProcess {
  readonly pid: number | undefined;
  /** Sends a message; returns false when the channel is closed. */
  send(message: unknown): boolean;
  onMessage(listener: (message: unknown) => void): void;
  /** Called exactly once when the process has exited. */
  onExit(listener: ExitListener): void;
  /** Signals the whole process group. */
  kill(signal: "SIGTERM" | "SIGKILL"): void;
  /** Closes the message channel; a well-behaved child exits when this happens. */
  disconnect(): void;
}

/**
 * Starts child processes with a message channel in their own process group, so the whole group can
 * be killed. Hides POSIX versus Windows differences.
 */
export interface ProcessLauncher {
  spawn(spec: ProcessSpec): ManagedProcess;
}
