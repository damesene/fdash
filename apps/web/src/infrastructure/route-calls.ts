import { routes } from "@fdash-app/contracts";
import { type CallOptions, HAND_WRITTEN_ROUTES, type RouteCalls } from "@fdash-app/web-core";
import type { CallRequest, RouteCaller } from "./route-caller.ts";

/**
 * The client's route calls, derived from the contracts' `routes` table (m6-change-amplification
 * B7): one method per JSON route, named like it, sending its request through the
 * {@link RouteCaller} (HTTP or the desktop app's port; validation, retries and errors there).
 * Stream routes (raw bytes) and the hand-written ones (`HAND_WRITTEN_ROUTES`) are left out.
 */
export function routeCalls(caller: RouteCaller): RouteCalls {
  const handWritten: readonly string[] = HAND_WRITTEN_ROUTES;
  const calls = Object.entries(routes).flatMap(([name, contract]) =>
    "streaming" in contract || handWritten.includes(name)
      ? []
      : [
          [
            name,
            (request: Omit<CallRequest, "signal" | "raw"> = {}, options: CallOptions = {}) =>
              caller.call(contract, { ...request, signal: options.signal }),
          ] as const,
        ],
  );
  return Object.fromEntries(calls) as unknown as RouteCalls;
}
