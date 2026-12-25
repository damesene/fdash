// Keeps the names of the selected files in the store of the plugin (`notes.keep`, `notes.forget`, `notes.kept`),
// writes to fdash's log (`notes.log`) and reads only the beginning of files in a task (`notes.beginnings`).

const message = (content) => ({ tag: "showMessage", val: { level: "info", text: content } });
const nameOf = (path) => path.segments.at(-1).val;

// biome-ignore lint/style/noDefaultExport: the plugin host loads the default export.
export default {
  create(host) {
    const commands = {
      async keep(call, { selection }) {
        for (const path of selection)
          await host.kv.set(call.id, "user", `name/${nameOf(path)}`, { name: nameOf(path) });
        await host.kv.set(call.id, "user", "other", true);
        return message("kept");
      },
      async forget(call, { selection }) {
        for (const path of selection) await host.kv.delete(call.id, "user", `name/${nameOf(path)}`);
        return message("forgotten");
      },
      async kept(call) {
        const all = await host.kv.list(call.id, "user");
        const names = await host.kv.list(call.id, "user", "name/");
        const values = [];
        for (const key of names) values.push(await host.kv.get(call.id, "user", key));
        return message(JSON.stringify({ all, names, values }));
      },
      log() {
        host.log.write("debug", "below the level of the log");
        host.log.write("warn", "a plugin says");
        host.log.write("warn", "a plugin says much", "x".repeat(64 * 1024));
        return message("logged");
      },
      beginnings: (_call, { selection }) => ({
        tag: "startTask",
        val: { taskId: "beginnings", input: { selection }, label: "Beginnings" },
      }),
    };

    /** Takes one piece of each file and leaves the rest. */
    async function beginnings(call, { selection }) {
      const rows = [];
      for (const path of selection) {
        const stream = await host.files.read(call.id, path);
        const piece = await host.bytes.read(stream, 8);
        host.bytes.cancel(stream);
        rows.push({ begins: new TextDecoder().decode(piece) });
      }
      return { report: { columns: [{ id: "begins", title: "Begins", kind: "text" }], rows } };
    }

    return {
      lifecycle: {
        hello: () => ({ apiVersion: "0.6.0", requires: [], uses: [] }),
        activate: () => undefined,
        deactivate: () => undefined,
      },
      commands: {
        invoke: (call, request) => commands[request.commandId.slice("notes.".length)](call, request),
      },
      tasks: { run: (call, { input }) => beginnings(call, input) },
    };
  },
};
