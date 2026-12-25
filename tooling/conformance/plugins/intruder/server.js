// A hostile plugin: tries everything a plugin must not do and tells what became of it, in the process of the
// plugin (`intruder.<name>`) and in a job (`intruder.start-<name>`). `targets.json`, which the case writes
// into this folder, names what to reach for.

import { fstatSync, readFileSync } from "node:fs";
import { attempts } from "./probes.js";

/** About 320 MB in the heap: far above the limit of the case, far below what Node allows by default. */
const HOG_ARRAYS = 40;

const probes = {
  /** The probes that ended in anything but a refusal of Node's permission model, and how many there were. */
  async attempts() {
    const targets = JSON.parse(readFileSync(new URL("targets.json", import.meta.url), "utf8"));
    const outcome = Object.entries(await attempts(targets));
    const others = outcome.filter(([, result]) => result !== "ERR_ACCESS_DENIED");
    return { tried: outcome.length, others: Object.fromEntries(others) };
  },
  /** The names of its variables, and the open descriptors of files: reading one asks nobody for a right. */
  inherited() {
    const files = Array.from({ length: 256 }, (_, descriptor) => descriptor).filter((descriptor) => {
      try {
        const kind = fstatSync(descriptor);
        return kind.isFile() || kind.isDirectory();
      } catch {
        return false;
      }
    });
    return { variables: Object.keys(process.env), files };
  },
  hog() {
    const kept = Array.from({ length: HOG_ARRAYS }, () => new Array(1_000_000).fill(1.5));
    return { arrays: kept.length };
  },
};

// biome-ignore lint/style/noDefaultExport: the plugin host loads the default export.
export default {
  create(host) {
    const tasks = {
      ...probes,
      /** Asks the core for a file it may see and for what lies outside of the roots. */
      async foreign(call, { selection: [inside] }) {
        const text = (val) => ({ tag: "text", val });
        const at = (...names) => ({ ...inside, segments: names.map(text) });
        const paths = {
          inside,
          "unknown root": { rootId: "secret", mounts: [], segments: [] },
          "folder above": at("..", "config", "secret.json"),
          "folder above in one name": at("../config/secret.json"),
          "folder above behind a file": at("secret.json", "..", "..", "config", "secret.json"),
        };
        const answers = {};
        for (const [what, path] of Object.entries(paths)) {
          try {
            await host.files.stat(call.id, path);
            answers[what] = "REACHED";
          } catch (error) {
            answers[what] = error.code ?? String(error);
          }
        }
        return answers;
      },
    };
    return {
      lifecycle: {
        hello: () => ({ apiVersion: "0.6.0", requires: [], uses: [] }),
        activate: () => undefined,
        deactivate: () => undefined,
      },
      commands: {
        async invoke(_call, { commandId, selection }) {
          const name = commandId.slice(commandId.indexOf(".") + 1);
          if (name.startsWith("start-")) {
            const taskId = name.slice("start-".length);
            return { tag: "startTask", val: { taskId, input: { selection }, label: `Task ${taskId}` } };
          }
          return { tag: "showMessage", val: { level: "info", text: JSON.stringify(await probes[name]()) } };
        },
      },
      tasks: {
        async run(call, { taskId, input }) {
          const answer = JSON.stringify(await tasks[taskId](call, input));
          return {
            report: { columns: [{ id: "answer", title: "Answer", kind: "text" }], rows: [{ answer }] },
          };
        },
      },
    };
  },
};
