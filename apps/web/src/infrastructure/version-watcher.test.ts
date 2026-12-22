import { API_VERSION } from "@fdash-app/contracts";
import type { CoreClient, ServerVersions } from "@fdash-app/web-core";
import { describe, expect, it } from "vitest";
import { CLIENT_BUILD, watchServerVersions } from "./version-watcher.ts";

/** The client's API major version, a newer major (incompatible) and an older minor of the same major. */
const major = Number(API_VERSION.split(".")[0]);
const NEXT_MAJOR = `${major + 1}.0.0`;
const SAME_MAJOR = `${major}.0.0`;

function harness() {
  let listener: (versions: ServerVersions) => void = () => undefined;
  const client = { onServerVersions: (next: typeof listener) => (listener = next) } as unknown as CoreClient;
  const stored = new Map<string, string>();
  const events: string[] = [];
  watchServerVersions(client, {
    reload: () => events.push("reload"),
    storage: { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value) },
    onReloadSuggested: (server) => events.push(`suggest ${server.build}`),
  });
  return { report: (versions: ServerVersions) => listener(versions), events };
}

describe("watchServerVersions", () => {
  it("reloads once per server build on an incompatible API, never in a loop", () => {
    const { report, events } = harness();
    report({ apiVersion: NEXT_MAJOR, build: "b9" });
    report({ apiVersion: NEXT_MAJOR, build: "b9" });
    expect(events).toEqual(["reload"]);
  });

  it("only suggests a reload for a new build with a compatible API, once", () => {
    const { report, events } = harness();
    report({ apiVersion: API_VERSION, build: `${CLIENT_BUILD}-next` });
    report({ apiVersion: API_VERSION, build: `${CLIENT_BUILD}-next` });
    report({ apiVersion: SAME_MAJOR, build: CLIENT_BUILD });
    expect(events).toEqual([`suggest ${CLIENT_BUILD}-next`]);
  });
});
