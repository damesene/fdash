/**
 * What the client does when the server reports its versions (C3, ADR-0015):
 * - `reloadRequired`: the API major version differs; the client's code cannot talk to this server,
 *   so it reloads itself at once (the new build is served).
 * - `reloadSuggested`: same API, different build; the client still works but is stale, so the UI
 *   asks the user to reload when convenient.
 * - `current`: nothing to do.
 */
export type VersionVerdict = "current" | "reloadSuggested" | "reloadRequired";

export interface ServerVersions {
  readonly apiVersion: string;
  readonly build: string;
}

export function checkServerVersions(client: ServerVersions, server: ServerVersions): VersionVerdict {
  const major = (version: string): string => version.split(".")[0] ?? version;
  if (major(client.apiVersion) !== major(server.apiVersion)) {
    return "reloadRequired";
  }
  return client.build === server.build ? "current" : "reloadSuggested";
}
