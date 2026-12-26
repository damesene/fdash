// Commands that answer, grow, crash or hang in the plugin's process (`tasks.<name>`), and tasks that do
// so in a job (`tasks.start-<task>`).

const MEBIBYTE = 1024 * 1024;
const text = (val) => ({ tag: "text", val });
const message = (content) => ({ tag: "showMessage", val: { level: "info", text: content } });
const nameOf = (path) => path.segments.at(-1).val;
const hang = () => {
  for (;;);
};
const crash = () => process.exit(3);

// biome-ignore lint/style/noDefaultExport: the plugin host loads the default export.
export default {
  create(host) {
    /** Buffers outside the heap, filled so that their memory is resident. */
    const kept = [];

    /** A line with fields, one of them named like one of fdash's own. */
    const logFields = () =>
      host.log.write("warn", "a plugin says", { count: 3, pluginId: "other", jobId: "other" });

    const commands = {
      echo: ({ selection }) => message(`selected ${selection.length}`),
      pid: () => message(String(process.pid)),
      grow() {
        for (let count = 0; count < 16; count += 1) kept.push(Buffer.alloc(16 * MEBIBYTE, 1));
        return message(`kept ${kept.length * 16} MB`);
      },
      log() {
        logFields();
        return message("logged");
      },
      crash,
      hang,
      /** A folder in which the operation of this plugin makes another. */
      make({ cwd, selection }) {
        const folder = { ...cwd, segments: [...cwd.segments, text("from-operation")] };
        const val = { operationId: "make", input: null, inputs: selection, declaredOutputs: [folder] };
        const operations = [{ tag: "pluginOperation", val }];
        return { tag: "submitPlan", val: { title: "Make", operations, conflictPolicy: "ask" } };
      },
    };

    const readAll = async (stream) => {
      const chunks = [];
      for (;;) {
        const chunk = await host.bytes.read(stream, 65_536);
        if (chunk.length === 0) return Buffer.concat(chunks);
        chunks.push(chunk);
      }
    };
    const readFile = async (call, path) => readAll(await host.files.read(call.id, path));
    const tasks = {
      async sizes(call, { selection }) {
        const rows = [];
        for (const path of selection) {
          const progress = { itemsDone: rows.length, itemsTotal: selection.length, current: nameOf(path) };
          host.job.progress(call.id, progress);
          rows.push({ name: nameOf(path), size: (await readFile(call, path)).length });
        }
        host.job.progress(call.id, { itemsDone: rows.length, itemsTotal: selection.length });
        const columns = [
          { id: "name", title: "Name", kind: "text" },
          { id: "size", title: "Size", kind: "number" },
        ];
        return { report: { title: "Sizes", columns, rows } };
      },
      /** Whether each folder can be changed. */
      async folders(call, { selection }) {
        const rows = [];
        for (const path of selection) {
          const { writable } = await host.files.stat(call.id, path);
          rows.push({ writable: writable ?? null });
        }
        return { report: { columns: [{ id: "writable", title: "Writable", kind: "text" }], rows } };
      },
      /** The code of the error that each file ends with when it is read. */
      async codes(call, { selection }) {
        const rows = [];
        for (const path of selection) {
          const answer = await readFile(call, path).then(
            () => "read",
            (error) => error.code,
          );
          rows.push({ answer });
        }
        return { report: { columns: [{ id: "answer", title: "Answer", kind: "text" }], rows } };
      },
      /** Reads a file up to the size it has now and to its end, asks after the first pieces and goes on. */
      async reread(call, { selection }) {
        const { size } = await host.files.stat(call.id, selection[0]);
        const streams = [
          await host.files.read(call.id, selection[0], 0, size),
          await host.files.read(call.id, selection[0]),
        ];
        for (const stream of streams) await host.bytes.read(stream, 65_536);
        const choices = [{ id: "on", label: "Go on" }];
        await host.job.ask(call.id, { title: "Wait", message: "Go on?", choices });
        const rows = [];
        for (const stream of streams) {
          const answer = await readAll(stream).then(
            () => "read",
            (error) => error.code,
          );
          rows.push({ answer });
        }
        return { report: { columns: [{ id: "answer", title: "Answer", kind: "text" }], rows } };
      },
      /** How many bytes reads that reach or begin past the end of a file of 5 bytes give. */
      async ends(call, { selection }) {
        const rows = [];
        for (const offset of [0, 3, 5, 50]) {
          const stream = await host.files.read(call.id, selection[0], offset, 99);
          const answer = await readAll(stream).then(
            (bytes) => String(bytes.length),
            (error) => error.code,
          );
          rows.push({ answer });
        }
        return { report: { columns: [{ id: "answer", title: "Answer", kind: "text" }], rows } };
      },
      plan(_call, { selection }) {
        const path = { ...selection[0], segments: [text("from-task")] };
        const operations = [{ tag: "mkdir", val: { path } }];
        return { plan: { title: "Create from-task", operations, conflictPolicy: "skip" } };
      },
      /** Puts another title between the first `<` and `>` of each file, and keeps every other byte. */
      async retag(call, { selection }) {
        const operations = [];
        for (const path of selection) {
          const { size, mtimeMs } = await host.files.stat(call.id, path);
          const head = await readAll(await host.files.read(call.id, path, 0, 64));
          const [start, end] = [head.indexOf("<") + 1, head.indexOf(">")];
          const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", head.subarray(0, end)));
          const sha256 = Buffer.from(digest).toString("hex");
          const expected = { size, mtimeMs, parts: [{ offset: 0, length: end, sha256 }] };
          const pieces = [
            { tag: "old", val: { offset: 0, length: start } },
            { tag: "new", val: text("new title") },
            { tag: "old", val: { offset: end, length: size - end } },
          ];
          const before = head.subarray(start, end).toString();
          const changes = [{ label: "Title", before, after: "new title" }];
          operations.push({ tag: "editFile", val: { path, expected, pieces, changes, keepTime: false } });
        }
        return { plan: { title: "Change titles", operations, conflictPolicy: "skip" } };
      },
      async ask(call) {
        const choices = [
          { id: "a", label: "A" },
          { id: "b", label: "B" },
        ];
        const { choice } = await host.job.ask(call.id, { title: "Pick", message: "Which one?", choices });
        return { report: { columns: [{ id: "choice", title: "Choice", kind: "text" }], rows: [{ choice }] } };
      },
      /** Makes the requests a file holds and reports the status or the code of the error of each. */
      async fetch(call, { selection }) {
        const rows = [];
        for (const request of JSON.parse(await readFile(call, selection[0]))) {
          try {
            const { status, body } = await host.http.fetch(call.id, request);
            await readAll(body);
            rows.push({ answer: String(status) });
          } catch (error) {
            rows.push({ answer: error.code ?? String(error) });
          }
        }
        return { report: { columns: [{ id: "answer", title: "Answer", kind: "text" }], rows } };
      },
      log() {
        logFields();
        return {};
      },
      crash,
      hang,
      /** The total of its progress is the id of its process, its total of bytes that of the job's worker. */
      async "tell-and-hang"(call) {
        host.job.progress(call.id, {
          itemsDone: 0,
          itemsTotal: process.pid,
          bytesTotal: process.ppid,
        });
        await new Promise((sent) => setTimeout(sent, 100));
        hang();
      },
    };

    return {
      lifecycle: {
        hello: () => ({ apiVersion: "0.6.0", requires: [], uses: [] }),
        activate: () => undefined,
        deactivate: () => undefined,
      },
      commands: {
        invoke(_call, request) {
          const name = request.commandId.slice(request.commandId.indexOf(".") + 1);
          if (!name.startsWith("start-")) return commands[name](request);
          const taskId = name.slice("start-".length);
          return {
            tag: "startTask",
            val: { taskId, input: { selection: request.selection }, label: `Task ${taskId}` },
          };
        },
      },
      operations: {
        run(call, { outputs: [folder] }) {
          const inside = { ...folder, segments: [...folder.segments, text("inside")] };
          return host.outputs.mkdir(call.id, inside);
        },
      },
      tasks: { run: (call, { taskId, input }) => tasks[taskId](call, input) },
    };
  },
};
