/**
 * The `protocolVersion` a peer announces in its first message (`ready` from the worker, `start`
 * from the supervisor), read before full validation (G19), so a peer of another version is told so
 * instead of getting a generic protocol error. `undefined` for any other message.
 */
export function announcedWorkerProtocolVersion(raw: unknown, type: "ready" | "start"): unknown {
  if (typeof raw !== "object" || raw === null) return undefined;
  const message = raw as { readonly type?: unknown; readonly protocolVersion?: unknown };
  return message.type === type ? message.protocolVersion : undefined;
}

/**
 * The details of an `incompatibleWorkerProtocol` failure (G19), the same shape whichever side
 * notices it (R-B5): each side's protocol version as JSON text, so a version of any type the peer
 * announced is kept as it was sent.
 */
export function incompatibleWorkerProtocolDetails(versions: {
  readonly worker: unknown;
  readonly server: unknown;
}): {
  readonly reason: "incompatibleWorkerProtocol";
  readonly workerVersion: string;
  readonly serverVersion: string;
} {
  return {
    reason: "incompatibleWorkerProtocol",
    workerVersion: versionText(versions.worker),
    serverVersion: versionText(versions.server),
  };
}

function versionText(version: unknown): string {
  return JSON.stringify(version) ?? String(version);
}
