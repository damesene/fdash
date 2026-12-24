import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { routes } from "@fdash-app/contracts";
import { HAND_WRITTEN_ROUTES } from "@fdash-app/web-core";
import { describe, expect, it } from "vitest";
import {
  CORE_CLIENT_FILE,
  coreClientViolations,
  ROUTE_CALLS_FILE,
  type RouteKinds,
  routeCallViolations,
} from "./derived-client.ts";
import { readSources } from "./read-sources.ts";
import { repoPath } from "./repo-path.ts";

/** Client calls are derived from the routes table, not written per route (B7). */

const repo = fileURLToPath(new URL("../../../", import.meta.url));

const kinds: RouteKinds = {
  json: new Set(
    Object.entries(routes)
      .filter(([, contract]) => !("streaming" in contract))
      .map(([name]) => name),
  ),
  handWritten: new Set(HAND_WRITTEN_ROUTES),
};

function webFiles(dir: string): string[] {
  return readdirSync(join(repo, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "test-support" ? [] : webFiles(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

describe("derived client calls", () => {
  it("the CoreClient port declares no hand-written JSON route method", () => {
    expect(coreClientViolations(readFileSync(join(repo, CORE_CLIENT_FILE), "utf8"), kinds)).toEqual([]);
  });

  it("the web app calls JSON routes only through the derived calls", async () => {
    const violations = (await readSources(webFiles("apps/web/src"))).flatMap(({ file, source }) =>
      routeCallViolations(repoPath(repo, join(repo, file)), source, kinds),
    );
    expect(violations).toEqual([]);
  });

  it("hand-written routes are JSON routes the derived calls leave out", () => {
    for (const name of HAND_WRITTEN_ROUTES) expect(kinds.json.has(name), name).toBe(true);
  });

  it("fail on a hand-written method per route (the old pattern)", () => {
    const port = [
      "export interface CoreClient extends RouteCalls {",
      "  listJobs(statuses?: readonly string[]): Promise<unknown>;",
      "  pluginFileUrl(pluginId: string, path: string): Promise<unknown>;",
      "  subscribe(listener: () => void): () => void;",
      "}",
    ].join("\n");
    expect(coreClientViolations(port, kinds)).toEqual([
      `${CORE_CLIENT_FILE}:2: "listJobs" is a JSON route; it is a derived call (RouteCalls)`,
    ]);
    const client = [
      "class HttpCoreClient {",
      "  listJobs() { return this.caller.call(routes.listJobs, {}); }",
      "  install(file: Blob) { return this.caller.call(routes.installPlugin, { raw: file }); }",
      "}",
    ].join("\n");
    const file = "apps/web/src/infrastructure/http-core-client.ts";
    expect(routeCallViolations(file, client, kinds)).toEqual([
      `${file}:2: calls the JSON route "listJobs" by hand; use the derived call`,
    ]);
    expect(routeCallViolations(ROUTE_CALLS_FILE, client, kinds)).toEqual([]);
  });
});
