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

    const commands = {
      echo: ({ selection }) => message(`selected ${selection.length}`),
      pid: () => message(String(process.pid)),
      grow() {
        for (let count = 0; count < 16; count += 1) kept.push(Buffer.alloc(16 * MEBIBYTE, 1));
        return message(`kept ${kept.length * 16} MB`);
      },
      crash,
      hang,
    };

    const sizeOf = async (call, path) => {
      const stream = await host.files.read(call.id, path);
      let size = 0;
      for (;;) {
        const chunk = await host.bytes.read(stream, 65_536);
        if (chunk.length === 0) return size;
        size += chunk.length;
      }
    };
    const tasks = {
      async sizes(call, { selection }) {
        const rows = [];
        for (const path of selection) {
          const progress = { itemsDone: rows.length, itemsTotal: selection.length, current: nameOf(path) };
          host.job.progress(call.id, progress);
          rows.push({ name: nameOf(path), size: await sizeOf(call, path) });
        }
        host.job.progress(call.id, { itemsDone: rows.length, itemsTotal: selection.length });
        const columns = [
          { id: "name", title: "Name", kind: "text" },
          { id: "size", title: "Size", kind: "number" },
        ];
        return { report: { title: "Sizes", columns, rows } };
      },
      plan(_call, { selection }) {
        const path = { ...selection[0], segments: [text("from-task")] };
        const operations = [{ tag: "mkdir", val: { path } }];
        return { plan: { title: "Create from-task", operations, conflictPolicy: "skip" } };
      },
      async ask(call) {
        const choices = [
          { id: "a", label: "A" },
          { id: "b", label: "B" },
        ];
        const { choice } = await host.job.ask(call.id, { title: "Pick", message: "Which one?", choices });
        return { report: { columns: [{ id: "choice", title: "Choice", kind: "text" }], rows: [{ choice }] } };
      },
      crash,
      hang,
    };

    return {
      lifecycle: {
        hello: () => ({ sdkVersion: "0.1.0", requires: [], uses: [] }),
        activate: () => undefined,
        deactivate: () => undefined,
      },
      commands: {
        invoke(_call, request) {
          const name = request.commandId.slice("tasks.".length);
          if (!name.startsWith("start-")) return commands[name](request);
          const taskId = name.slice("start-".length);
          return {
            tag: "startTask",
            val: { taskId, input: { selection: request.selection }, label: `Task ${taskId}` },
          };
        },
      },
      tasks: { run: (call, { taskId, input }) => tasks[taskId](call, input) },
    };
  },
};
