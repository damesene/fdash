import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { testPath as p } from "@fdash-app/application/testing";
import type { Core } from "@fdash-app/core-api";
import { planToDto } from "@fdash-app/core-api/wire";
import { OWNER_IDENTITY, unwrap } from "@fdash-app/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createIsolationCore, type IsolationCore, untilStatus } from "../test-support/isolation-core.ts";
import { writeMovieOrganizerPlugin } from "../test-support/movie-organizer-fixture.ts";
import { createTempDir, type TempDir } from "../test-support/temp-dir.ts";

/** The fake movie database: a loopback HTTP server answering `/search`, never the internet. */
const MOVIES: Readonly<Record<string, readonly { title: string; year: number; id: number }[]>> = {
  "Alien|1979": [{ title: "Alien", year: 1979, id: 348 }],
  "The Thing|1982": [{ title: "The Thing", year: 1982, id: 1091 }],
  "Nosferatu|": [
    { title: "Nosferatu", year: 1922, id: 653 },
    { title: "Nosferatu", year: 2024, id: 426_063 },
  ],
};

async function startDatabase(): Promise<{ server: Server; host: string; queries: string[] }> {
  const queries: string[] = [];
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://database");
    queries.push(`${url.pathname}?${url.searchParams}`);
    const key = `${url.searchParams.get("title")}|${url.searchParams.get("year") ?? ""}`;
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ results: MOVIES[key] ?? [] }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return { server, host: `127.0.0.1:${port}`, queries };
}

/**
 * The movie organizer contract test (brief 8.11, m5-plan item 20): a fake plugin of the reference
 * scenario's shape goes through the real plugin host (its commands), a real job worker with the
 * plugin in a sandbox process (its task: files, settings, kv and HTTP over the worker) and the
 * core's plan path: the task's plan is validated and stored for the preview, the user deselects
 * an uncertain match, and the rest runs as an ordinary plan job that moves files and writes
 * `.nfo` files, whose content reaches the worker on a binary stream (P-13).
 */
describe("movie organizer contract (brief 8.11)", { timeout: 60_000 }, () => {
  let dir: TempDir;
  let isolated: IsolationCore | undefined;
  let database: Awaited<ReturnType<typeof startDatabase>>;
  const movies = (...names: string[]) => join(dir.path, "media", "movies", ...names);

  beforeEach(async () => {
    dir = createTempDir("movie-organizer");
    database = await startDatabase();
    mkdirSync(movies("Heat (1995)"), { recursive: true });
    for (const name of ["Alien.1979.mkv", "The.Thing.1982.mp4", "Nosferatu.mkv", "notes.txt"]) {
      writeFileSync(movies(name), `video of ${name}`);
    }
    writeFileSync(movies("Heat (1995)", "Heat.1995.mkv"), "already organized");
    writeMovieOrganizerPlugin(join(dir.path, "builtin"), {
      databaseHost: database.host,
      configDir: dir.path,
      folderTemplate: "{title} ({year})",
    });
  });

  afterEach(async () => {
    await isolated?.close();
    isolated = undefined;
    await new Promise((resolve) => database.server.close(resolve));
    dir.remove();
  });

  async function start(): Promise<Core> {
    isolated = await createIsolationCore(dir.path, { builtinPluginsDir: join(dir.path, "builtin") });
    return isolated.core;
  }

  const context = (selection: string) => ({
    selection: [p(selection)],
    cwd: p("/media"),
    layout: "dual",
    pointer: "fine",
  });

  it("scans over HTTP, previews the plan, runs the confirmed part as a job and caches the years", async () => {
    const core = await start();
    // 1-2: the command starts the task `scan` with the selected folder.
    const started = unwrap(
      await core.useCases.invokePluginCommand.execute(
        OWNER_IDENTITY,
        "movies",
        "movies.organize",
        context("/media/movies"),
      ),
    );
    if (started.type !== "task") throw new Error(`expected a task, got ${started.type}`);
    // 3-4: the task looks each movie up and returns a plan and a report.
    const scanned = await untilStatus(core, started.job.job.id, ["succeeded", "failed"]);
    expect(scanned.job.status, JSON.stringify(scanned.job.error)).toBe("succeeded");
    expect(database.queries.sort()).toEqual([
      "/search?title=Alien&year=1979",
      "/search?title=Nosferatu",
      "/search?title=The+Thing&year=1982",
    ]);
    expect(unwrap(await core.useCases.getJobReport.execute(OWNER_IDENTITY, scanned.job.id)).rows).toEqual([
      { file: "Nosferatu.mkv", match: "Nosferatu (1922)", candidates: 2 },
    ]);
    const planId = scanned.job.result?.planId;
    if (planId === undefined) throw new Error("The task returned no plan");

    // 5: the core shows the plan; a plugin plan always needs confirmation.
    const preview = unwrap(await core.useCases.getPlan.execute(OWNER_IDENTITY, planId));
    expect(preview.plan.origin).toEqual({ kind: "plugin", pluginId: "movies" });
    expect(preview.plan.requiresConfirmation).toBe(true);
    const shown = planToDto(preview.plan);
    const labels = shown.operations.map((operation) =>
      operation.type === "move" ? `move ${JSON.stringify(operation.from.segments.at(-1))}` : operation.type,
    );
    // Per movie: its folder, the move into it and its .nfo file (movies in listing order).
    expect([...labels].sort()).toEqual([
      "mkdir",
      "mkdir",
      "mkdir",
      'move "Alien.1979.mkv"',
      'move "Nosferatu.mkv"',
      'move "The.Thing.1982.mp4"',
      "writeFile",
      "writeFile",
      "writeFile",
    ]);
    expect(labels.filter((_label, index) => index % 3 === 0)).toEqual(["mkdir", "mkdir", "mkdir"]);
    // The preview names the .nfo files' size and digest, never their content (P-13).
    expect(JSON.stringify(shown)).not.toContain("<movie>");
    expect(existsSync(movies("Alien (1979)"))).toBe(false);
    const nosferatu = shown.operations.flatMap((operation, index) =>
      JSON.stringify(operation).includes("Nosferatu") ? [index] : [],
    );
    const first = nosferatu[0] ?? -1;
    expect(nosferatu).toEqual([first, first + 1, first + 2]);

    // 6: the user deselects the uncertain match and confirms; the rest runs as a plan job.
    const job = unwrap(await core.useCases.submitPlan.execute(OWNER_IDENTITY, planId, nosferatu)).job;
    const ran = await untilStatus(core, job.id, ["succeeded", "failed"]);
    expect(ran.job.status, JSON.stringify(ran.job.error)).toBe("succeeded");
    expect(readFileSync(movies("Alien (1979)", "Alien.1979.mkv"), "utf8")).toBe("video of Alien.1979.mkv");
    expect(readFileSync(movies("Alien (1979)", "movie.nfo"), "utf8")).toBe(
      "<movie><title>Alien</title><year>1979</year><id>348</id></movie>\n",
    );
    expect(readFileSync(movies("The Thing (1982)", "movie.nfo"), "utf8")).toContain("<id>1091</id>");
    expect(existsSync(movies("Alien.1979.mkv"))).toBe(false);
    expect(existsSync(movies("Nosferatu.mkv"))).toBe(true);
    expect(existsSync(movies("Nosferatu (1922)"))).toBe(false);
    expect(existsSync(movies("notes.txt"))).toBe(true);
    expect(readFileSync(movies("Heat (1995)", "Heat.1995.mkv"), "utf8")).toBe("already organized");

    // 7: the years the task cached are what a "Year" column of the plugin shows.
    const year = unwrap(
      await core.useCases.invokePluginCommand.execute(
        OWNER_IDENTITY,
        "movies",
        "movies.year",
        context("/media/movies/Alien (1979)/Alien.1979.mkv"),
      ),
    );
    expect(year).toMatchObject({ type: "message", text: "1979" });
  });

  it("fails the scan when the database is not in the plugin's network permission", async () => {
    // The settings point at the database, but the manifest allows another port only.
    const other = await startDatabase();
    writeMovieOrganizerPlugin(join(dir.path, "builtin"), {
      databaseHost: other.host,
      configDir: dir.path,
      folderTemplate: "{title} ({year})",
    });
    writeFileSync(
      join(dir.path, "plugin-data", "movies", "settings.json"),
      JSON.stringify({ schemaVersion: 1, values: { database: `http://${database.host}` } }),
    );
    try {
      const core = await start();
      const started = unwrap(
        await core.useCases.invokePluginCommand.execute(
          OWNER_IDENTITY,
          "movies",
          "movies.organize",
          context("/media/movies"),
        ),
      );
      if (started.type !== "task") throw new Error(`expected a task, got ${started.type}`);
      const failed = await untilStatus(core, started.job.job.id, ["succeeded", "failed"]);
      expect(failed.job.status).toBe("failed");
      expect(failed.job.error).toMatchObject({
        code: "PLUGIN_ERROR",
        details: { pluginId: "movies", reason: "permissionDenied" },
      });
      expect(database.queries).toEqual([]);
      expect(other.queries).toEqual([]);
    } finally {
      await new Promise((resolve) => other.server.close(resolve));
    }
  });
});
