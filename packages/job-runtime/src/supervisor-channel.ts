/** The worker's side of the IPC channel to the supervisor (the server's WorkerPool). */
export interface SupervisorChannel {
  send(message: unknown): void;
  onMessage(listener: (message: unknown) => void): void;
  /** Called once when the supervisor goes away (the channel closed). */
  onDisconnect(listener: () => void): void;
}

/** How the worker process ends; the entry point maps this to `process.exit`. */
export type WorkerExit = (code: number) => void;
