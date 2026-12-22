import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * A fake movie organizer (brief 8.11), written as a built-in plugin into `dir/movies/` for the
 * contract test. It is the reference scenario in small, in the module shape `definePlugin`
 * produces (like `plugin-fixtures.ts`):
 *
 * - `movies.organize` on a folder starts the task `scan` with the folder.
 * - `scan` (in a sandbox of a job worker) lists the folder through `files`, keeps video files
 *   lying directly in it (`.mkv`, `.mp4`), parses title and year from names like
 *   `The.Thing.1982.mp4`, looks each one up with `http.fetch` at `<database>/search?title=&year=`
 *   and builds the target folder from the `folderTemplate` setting. It returns a plan (`mkdir`,
 *   `move`, `writeFile` of `movie.nfo` per movie) and a report of the uncertain matches (several
 *   results), and caches each year in its global kv (`year:<file name>`).
 * - `movies.year` shows the cached year of the selected file, as a "Year" column would.
 */
const SERVER_CODE = `
const text = (val) => ({ tag: "text", val });
const VIDEO = /\\.(mkv|mp4)$/i;

export default {
  create(host) {
    const readText = async (stream) => {
      const chunks = [];
      for (;;) {
        const chunk = await host.bytes.read(stream, 65536);
        if (chunk.length === 0) break;
        chunks.push(...chunk);
      }
      return new TextDecoder().decode(new Uint8Array(chunks));
    };
    const listAll = async (call, folder) => {
      const entries = [];
      let cursor;
      do {
        const page = await host.files.listDir(call.id, folder, cursor);
        entries.push(...page.entries);
        cursor = page.cursor;
      } while (cursor !== undefined);
      return entries;
    };
    const parse = (name) => {
      const base = name.replace(VIDEO, "");
      const match = /^(.*?)[. ](\\d{4})$/.exec(base);
      const words = (match ? match[1] : base).split(/[. ]+/).join(" ");
      return match ? { title: words, year: Number(match[2]) } : { title: words };
    };
    const lookup = async (call, database, wanted) => {
      const query = new URLSearchParams({ title: wanted.title, ...(wanted.year ? { year: String(wanted.year) } : {}) });
      const response = await host.http.fetch(call.id, {
        method: "GET",
        url: database + "/search?" + query,
        headers: [{ name: "accept", value: "application/json" }],
      });
      const body = JSON.parse(await readText(response.body));
      if (response.status !== 200) throw Object.assign(new Error("lookup failed"), { code: "ioError" });
      return body.results;
    };
    const nfo = (movie) =>
      "<movie><title>" + movie.title + "</title><year>" + movie.year + "</year><id>" + movie.id + "</id></movie>\\n";
    const tasks = {
      async scan(call, input) {
        const settings = await host.settings.get(call.id);
        const template = settings.folderTemplate ?? "{title} ({year})";
        const folder = input.folder;
        const videos = (await listAll(call, folder)).filter(
          (entry) => entry.kind === "file" && entry.name.tag === "text" && VIDEO.test(entry.name.val),
        );
        const operations = [];
        const uncertain = [];
        let done = 0;
        for (const video of videos) {
          const name = video.name.val;
          host.job.progress(call.id, { itemsDone: done, itemsTotal: videos.length, current: name });
          const results = await lookup(call, input.database, parse(name));
          done += 1;
          const movie = results[0];
          if (movie === undefined) continue;
          if (results.length > 1) uncertain.push({ file: name, match: movie.title + " (" + movie.year + ")", candidates: results.length });
          await host.kv.set(call.id, "global", "year:" + name, movie.year);
          const target = { ...folder, segments: [...folder.segments, text(template.replace("{title}", movie.title).replace("{year}", String(movie.year)))] };
          operations.push(
            { tag: "mkdir", val: { path: target } },
            { tag: "move", val: { from: { ...folder, segments: [...folder.segments, video.name] }, to: { ...target, segments: [...target.segments, video.name] } } },
            { tag: "writeFile", val: { path: { ...target, segments: [...target.segments, text("movie.nfo")] }, content: text(nfo(movie)) } },
          );
        }
        host.job.progress(call.id, { itemsDone: done, itemsTotal: videos.length });
        return {
          plan: { title: "Organize movies", operations, conflictPolicy: "skip" },
          report: {
            title: "Uncertain matches",
            columns: [
              { id: "file", title: "File", kind: "text" },
              { id: "match", title: "Match", kind: "text" },
              { id: "candidates", title: "Candidates", kind: "number" },
            ],
            rows: uncertain,
          },
        };
      },
    };
    return {
      lifecycle: {
        hello: () => ({ sdkVersion: "0.1.0", requires: ["commands", "tasks", "files.read", "http.fetch", "kv.global", "settings.read"], uses: ["job.progress"] }),
        activate() {},
        deactivate() {},
      },
      commands: {
        async invoke(call, request) {
          if (request.commandId === "movies.year") {
            const name = request.selection[0].segments.at(-1).val;
            const year = await host.kv.get(call.id, "global", "year:" + name);
            return { tag: "showMessage", val: { level: "info", text: year === null ? "unknown" : String(year) } };
          }
          const settings = await host.settings.get(call.id);
          return {
            tag: "startTask",
            val: { taskId: "scan", input: { folder: request.selection[0], database: settings.database }, label: "Organize movies" },
          };
        },
      },
      tasks: {
        run(call, request) {
          const task = tasks[request.taskId];
          if (task === undefined) throw Object.assign(new Error("unknown task"), { code: "notFound" });
          return task(call, request.input);
        },
      },
    };
  },
};
`;

/**
 * Writes the fake movie organizer into `dir/movies/`, allowed to reach `databaseHost` (`host:port`)
 * only, with its settings (`database` URL, `folderTemplate`) stored in `configDir` as the owner
 * would have saved them.
 */
export function writeMovieOrganizerPlugin(
  dir: string,
  options: { readonly databaseHost: string; readonly configDir: string; readonly folderTemplate: string },
): void {
  const folder = join(dir, "movies");
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    join(folder, "manifest.json"),
    JSON.stringify({
      id: "movies",
      name: "Movie organizer",
      version: "1.0.0",
      sdk: "^0.1.0",
      entry: { server: "server.js" },
      permissions: { fs: "read", network: [options.databaseHost] },
      contributes: {
        commands: [
          { id: "movies.organize", title: "Organize movies", placements: ["palette"] },
          { id: "movies.year", title: "Year", placements: ["palette"] },
        ],
      },
    }),
  );
  writeFileSync(join(folder, "server.js"), SERVER_CODE);
  const settings = join(options.configDir, "plugin-data", "movies");
  mkdirSync(settings, { recursive: true });
  writeFileSync(
    join(settings, "settings.json"),
    JSON.stringify({
      schemaVersion: 1,
      values: { database: `http://${options.databaseHost}`, folderTemplate: options.folderTemplate },
    }),
  );
}
