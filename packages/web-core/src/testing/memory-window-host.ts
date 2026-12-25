import type { AppToDetached, DetachedToApp } from "@fdash-app/contracts";
import type { OpenedWindow, WindowHost } from "../ports/window-host.ts";

/** Windows in memory: a test opens them through the port and speaks for them. */
export class MemoryWindowHost implements WindowHost {
  /** Whether the environment opens no windows. */
  blocked = false;
  readonly posted: AppToDetached[] = [];
  readonly #open = new Map<string, (() => void) | undefined>();
  readonly #listeners = new Set<(message: DetachedToApp) => void>();
  readonly #leave = new Set<() => void>();

  get openWindows(): readonly string[] {
    return [...this.#open.keys()];
  }

  open(windowId: string): OpenedWindow | undefined {
    if (this.blocked) return undefined;
    this.#open.set(windowId, undefined);
    return {
      onClosed: (listener) => {
        this.#open.set(windowId, listener);
      },
      isClosed: () => !this.#open.has(windowId),
      close: () => {
        this.#open.delete(windowId);
      },
    };
  }

  post(message: AppToDetached): void {
    this.posted.push(message);
  }

  onMessage(listener: (message: DetachedToApp) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  onLeave(listener: () => void): () => void {
    this.#leave.add(listener);
    return () => this.#leave.delete(listener);
  }

  /** The app's window is closed or reloaded. */
  leave(): void {
    for (const listener of this.#leave) listener();
  }

  /** A window says something. */
  say(message: DetachedToApp): void {
    for (const listener of this.#listeners) listener(message);
  }

  /** The user closes a window, and `onClosed` has not said so yet. */
  closeUnnoticed(windowId: string): void {
    this.#open.delete(windowId);
  }

  /** The user closes a window. */
  closeByUser(windowId: string): void {
    const listener = this.#open.get(windowId);
    this.#open.delete(windowId);
    listener?.();
  }
}
