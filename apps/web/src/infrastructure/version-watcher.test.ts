import type { CoreClient, ServerVersions } from "@fdash/web-core";
import { describe, expect, it } from "vitest";
import { CLIENT_BUILD, watchServerVersions } from "./version-watcher.ts";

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
    report({ apiVersion: "2.0.0", build: "b9" });
    report({ apiVersion: "2.0.0", build: "b9" });
    expect(events).toEqual(["reload"]);
  });

  it("only suggests a reload for a new build with a compatible API, once", () => {
    const { report, events } = harness();
    report({ apiVersion: "1.4.0", build: `${CLIENT_BUILD}-next` });
    report({ apiVersion: "1.4.0", build: `${CLIENT_BUILD}-next` });
    report({ apiVersion: "1.0.0", build: CLIENT_BUILD });
    expect(events).toEqual([`suggest ${CLIENT_BUILD}-next`]);
  });
});
