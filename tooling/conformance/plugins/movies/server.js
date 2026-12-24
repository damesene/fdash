// The reference scenario of the brief (8.11) in small: `movies.organize` on a folder starts a task that looks
// up each video of the folder in a database over HTTP and returns a plan (a folder, the move into it and an
// `.nfo` file per movie) with a report of the uncertain matches. It keeps the years it found, which
// `movies.year` tells. The database and the names of the folders are settings of the plugin.

const VIDEO = /\.(mkv|mp4)$/i;
const text = (val) => ({ tag: "text", val });
const within = (folder, ...names) => ({ ...folder, segments: [...folder.segments, ...names] });
const nameOf = (movie) => `${movie.title} (${movie.year})`;
const nfoOf = ({ title, year, id }) =>
  `<movie><title>${title}</title><year>${year}</year><id>${id}</id></movie>\n`;

/** The title and the year of a name such as `The.Thing.1982.mp4`. */
function parse(name) {
  const base = name.replace(VIDEO, "");
  const [, title = base, year] = /^(.*?)[. ](\d{4})$/.exec(base) ?? [];
  return { title: title.split(/[. ]+/).join(" "), ...(year === undefined ? {} : { year }) };
}

// biome-ignore lint/style/noDefaultExport: the plugin host loads the default export.
export default {
  create(host) {
    const readJson = async (stream) => {
      const chunks = [];
      for (;;) {
        const chunk = await host.bytes.read(stream, 65_536);
        if (chunk.length === 0) return JSON.parse(Buffer.concat(chunks).toString("utf8"));
        chunks.push(chunk);
      }
    };
    const videosIn = async (call, folder) => {
      const entries = [];
      let cursor;
      do {
        const page = await host.files.listDir(call.id, folder, cursor);
        entries.push(...page.entries);
        cursor = page.cursor;
      } while (cursor !== undefined);
      return entries.filter(
        ({ kind, name }) => kind === "file" && name.tag === "text" && VIDEO.test(name.val),
      );
    };
    const lookUp = async (call, database, wanted) => {
      const { status, body } = await host.http.fetch(call.id, {
        method: "GET",
        url: `${database}/search?${new URLSearchParams(wanted)}`,
        headers: [{ name: "accept", value: "application/json" }],
      });
      const answer = await readJson(body);
      if (status !== 200) throw Object.assign(new Error("lookup failed"), { code: "ioError" });
      return answer.results;
    };

    async function scan(call, { folder }) {
      const { database, folderTemplate } = await host.settings.get(call.id);
      const videos = await videosIn(call, folder);
      const operations = [];
      const rows = [];
      for (const [itemsDone, { name }] of videos.entries()) {
        host.job.progress(call.id, { itemsDone, itemsTotal: videos.length, current: name.val });
        const results = await lookUp(call, database, parse(name.val));
        const [movie] = results;
        if (movie === undefined) continue;
        if (results.length > 1)
          rows.push({ file: name.val, match: nameOf(movie), candidates: results.length });
        await host.kv.set(call.id, "global", `year:${name.val}`, movie.year);
        const target = within(
          folder,
          text(folderTemplate.replace("{title}", movie.title).replace("{year}", movie.year)),
        );
        operations.push(
          { tag: "mkdir", val: { path: target } },
          { tag: "move", val: { from: within(folder, name), to: within(target, name) } },
          { tag: "writeFile", val: { path: within(target, text("movie.nfo")), content: text(nfoOf(movie)) } },
        );
      }
      host.job.progress(call.id, { itemsDone: videos.length, itemsTotal: videos.length });
      const columns = [
        { id: "file", title: "File", kind: "text" },
        { id: "match", title: "Match", kind: "text" },
        { id: "candidates", title: "Candidates", kind: "number" },
      ];
      return {
        plan: { title: "Organize movies", operations, conflictPolicy: "skip" },
        report: { title: "Uncertain matches", columns, rows },
      };
    }

    const requires = ["commands", "tasks", "files.read", "http.fetch", "kv.global", "settings.read"];
    return {
      lifecycle: {
        hello: () => ({ sdkVersion: "0.1.0", requires, uses: ["job.progress"] }),
        activate: () => undefined,
        deactivate: () => undefined,
      },
      commands: {
        async invoke(call, { commandId, selection }) {
          const [selected] = selection;
          if (commandId === "movies.organize")
            return {
              tag: "startTask",
              val: { taskId: "scan", input: { folder: selected }, label: "Organize movies" },
            };
          const year = await host.kv.get(call.id, "global", `year:${selected.segments.at(-1).val}`);
          return { tag: "showMessage", val: { level: "info", text: String(year ?? "unknown") } };
        },
      },
      tasks: { run: (call, { input }) => scan(call, input) },
    };
  },
};
