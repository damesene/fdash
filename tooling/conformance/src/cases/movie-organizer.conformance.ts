import { once } from "node:events";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import {
  type OperationDto,
  type PlanDto,
  PlanSchema,
  PluginSettingsResponseSchema,
} from "@fdash-app/contracts";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type CoreFolders, type TestedCore, useTestedCore } from "../harness/core.ts";
import { reportOf, runCommand } from "../harness/plugins.ts";
import { change, inMedia, jobIn, submit } from "../harness/requests.ts";

/** What the database of movies answers, by the title and the year it is asked for. */
const FOUND: Readonly<Record<string, readonly { title: string; year: number; id: number }[]>> = {
  "title=Alien&year=1979": [{ title: "Alien", year: 1979, id: 348 }],
  "title=The+Thing&year=1982": [{ title: "The Thing", year: 1982, id: 1091 }],
  "title=Nosferatu": [
    { title: "Nosferatu", year: 1922, id: 653 },
    { title: "Nosferatu", year: 2024, id: 426_063 },
  ],
};
/** What it was asked. */
const queries: string[] = [];
const database = createServer((request, response) => {
  const query = new URL(request.url ?? "/", "http://database").searchParams.toString();
  queries.push(query);
  response.setHeader("content-type", "application/json");
  response.end(JSON.stringify({ results: FOUND[query] ?? [] }));
});
database.listen(0, "127.0.0.1");
await once(database, "listening");
const host = `127.0.0.1:${(database.address() as AddressInfo).port}`;

const VIDEOS = ["Alien.1979.mkv", "Nosferatu.mkv", "The.Thing.1982.mp4"];

/** The movies of the case, and the plugin with the permission to reach `allowed`. */
const prepareWith = (allowed: string) => async (folders: CoreFolders) => {
  const file = join(folders.plugins, "movies/manifest.json");
  const manifest = await readFile(file, "utf8");
  await writeFile(file, manifest.replace('"network": []', `"network": ["${allowed}"]`));
  await mkdir(join(folders.media, "movies/Heat (1995)"), { recursive: true });
  for (const name of [...VIDEOS, "notes.txt", "Heat (1995)/Heat.1995.mkv"])
    await writeFile(join(folders.media, "movies", name), `content of ${name}`);
};

/** Saves the settings of the plugin as its owner does. */
async function saveSettings(core: TestedCore, values: object): Promise<void> {
  const before = await core.request("/plugins/movies/settings");
  const { revision } = PluginSettingsResponseSchema.parse(await before.json());
  const match = { "if-match": `"${revision}"` };
  const saved = await change(core, "PATCH", "/plugins/movies/settings", { values }, match);
  expect(saved.status, await saved.text()).toBe(200);
}

async function scan(core: TestedCore) {
  const { job } = await runCommand(core, "task", "movies.organize", [inMedia("movies")]);
  return jobIn(core, job.id, "succeeded", "failed");
}

const kindOf = (operation: OperationDto) =>
  operation.type === "move" ? `move ${JSON.stringify(operation.from.segments.at(-1))}` : operation.type;

/** The reference scenario of the brief (8.11): a plugin that organizes movies. */
describe("a movie organizer", { timeout: 60_000 }, () => {
  beforeEach(() => void queries.splice(0));
  afterAll(() => void database.close());

  describe("that may reach its database", () => {
    const core = useTestedCore({ plugins: true, prepare: prepareWith(host) });
    beforeAll(() => saveSettings(core(), { database: `http://${host}`, folderTemplate: "{title} [{year}]" }));
    const contentOf = (...path: string[]) => readFile(join(core().media, "movies", ...path), "utf8");

    it("scans, shows its plan, and does what the user leaves of it", async () => {
      const scanned = await scan(core());
      expect(scanned.status, JSON.stringify(scanned.error)).toBe("succeeded");
      expect([...queries].sort()).toEqual(Object.keys(FOUND).sort());
      expect((await reportOf(core(), scanned.id)).rows).toEqual([
        { file: "Nosferatu.mkv", match: "Nosferatu (1922)", candidates: 2 },
      ]);

      const planId = scanned.result?.planId ?? "none";
      const plan = await planOf(planId);
      expect(plan).toMatchObject({
        origin: { kind: "plugin", pluginId: "movies" },
        requiresConfirmation: true,
      });
      // The content of a file to write is not shown, only its size and digest.
      expect(JSON.stringify(plan)).not.toContain("<movie>");
      expect(plan.operations.map(kindOf).sort()).toEqual([
        ...["mkdir", "mkdir", "mkdir"],
        ...VIDEOS.map((name) => `move "${name}"`),
        ...["writeFile", "writeFile", "writeFile"],
      ]);
      expect((await readdir(join(core().media, "movies"))).sort()).toEqual(
        [...VIDEOS, "Heat (1995)", "notes.txt"].sort(),
      );

      const uncertain = plan.operations.flatMap((operation, index) =>
        JSON.stringify(operation).includes("Nosferatu") ? [index] : [],
      );
      expect(uncertain).toHaveLength(3);
      const done = await jobIn(core(), (await submit(core(), planId, uncertain)).id, "succeeded", "failed");
      expect(done.status, JSON.stringify(done.error)).toBe("succeeded");
      expect((await readdir(join(core().media, "movies"))).sort()).toEqual(
        ["Alien [1979]", "Heat (1995)", "Nosferatu.mkv", "The Thing [1982]", "notes.txt"].sort(),
      );
      expect(await contentOf("Alien [1979]", "Alien.1979.mkv")).toBe("content of Alien.1979.mkv");
      expect(await contentOf("Alien [1979]", "movie.nfo")).toBe(
        "<movie><title>Alien</title><year>1979</year><id>348</id></movie>\n",
      );
      expect(await contentOf("The Thing [1982]", "movie.nfo")).toContain("<id>1091</id>");

      // What the task kept in its sandbox the plugin's own process knows.
      const moved = [inMedia("movies", "Alien [1979]", "Alien.1979.mkv")];
      expect((await runCommand(core(), "message", "movies.year", moved)).text).toBe("1979");
    });

    async function planOf(id: string): Promise<PlanDto> {
      const response = await core().request(`/plans/${id}`);
      expect(response.status).toBe(200);
      return PlanSchema.parse(await response.json());
    }
  });

  describe("whose database is not among the hosts it may reach", () => {
    // The same machine, another port.
    const core = useTestedCore({ plugins: true, prepare: prepareWith("127.0.0.1:1") });
    beforeAll(() => saveSettings(core(), { database: `http://${host}` }));

    it("fails and reaches nobody", async () => {
      const failed = await scan(core());
      expect(failed.status).toBe("failed");
      expect(failed.error).toMatchObject({
        code: "PLUGIN_ERROR",
        details: { pluginId: "movies", reason: "permissionDenied" },
      });
      expect(queries).toEqual([]);
    });
  });
});
