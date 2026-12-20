/**
 * The part of `AbortSignal` the core relies on. Declared here because the pure layers have no host
 * types; Node's and the browser's `AbortSignal` satisfy it structurally.
 */
export interface CancellationSignal {
  readonly aborted: boolean;
  addEventListener(type: "abort", listener: () => void, options?: { readonly once?: boolean }): void;
  removeEventListener(type: "abort", listener: () => void): void;
}
