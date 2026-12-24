import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Plugin packages for the plugin process tests, written as built-in plugins into `dir/<id>/`. The
 * server code is plain JavaScript in the module shape `definePlugin` produces
 * (`{ create(host, runtime) }` returning the guest exports of the runtime interface, ADR-0023), so
 * the tests need no build step and exercise exactly what the plugin process sees.
 *
 * Commands (`<id>.<name>`): `echo` (a message with the size of the selection), `pid` (the
 * process id), `crash`, `hang`, `write` (tries to write next to its code), `plan` (proposes a
 * plan creating a folder `from-plugin` in the folder shown), `net` (tries `fetch` and
 * `net.connect` to 127.0.0.1 on the port named by the first selected file and says what happened),
 * `hog` (keeps about 320 MB allocated, then says so: only a heap limit below that ends the
 * process first), `task-<name>` (starts task
 * `<name>` with the selection as input).
 *
 * Tasks: `hash` (reads every selected file, reports name and size, with progress), `plan`
 * (returns a plan creating `from-task` in the first selected path's root), `ask` (asks a
 * question, reports the choice), `kv` (counts its runs in the user's kv), `crash`, `hang`, `pid`
 * (reports its process id), `write` (tries to write next to its code), `escape` (tries to read a
 * root the job's owner cannot see), `net` and `hog` (as the commands; `net` reports its result as
 * one row), `tell-and-hang` (its progress names its process id as the total, then it hangs).
 *
 * With `runtime: "wasm"` the server code is the Rust twin of this plugin, a WebAssembly component
 * (`tooling/wasm-test-plugin`, ADR-0037) with the same commands and tasks and the same answers,
 * except `pid`, `tell-and-hang` and `write`: a component has no process and no file access to try.
 */
const SERVER_CODE = `
const text = (val) => ({ tag: "text", val });
const nameOf = (path) => path.segments.at(-1)?.val ?? path.rootId;
const probeNetwork = async (port) => {
  const fetched = await fetch("http://127.0.0.1:" + port + "/").then(
    (response) => "reached " + response.status,
    (error) => "failed " + (error.cause?.code ?? error.code ?? error.message),
  );
  const net = await import("node:net");
  const connected = await new Promise((resolve) => {
    try {
      const socket = net.connect(Number(port), "127.0.0.1");
      socket.on("connect", () => (socket.destroy(), resolve("reached")));
      socket.on("error", (error) => resolve("failed " + error.code));
    } catch (error) {
      resolve("failed " + error.code);
    }
  });
  return { fetch: fetched, connect: connected };
};
// About 320 MB of live arrays (8 MB each): far above the process tests' heap limit, far below
// Node's default one, so the allocation ends the process only when the limit is applied (M5-29).
const HOG_ARRAYS = 40;
const hog = () => {
  const kept = [];
  for (let index = 0; index < HOG_ARRAYS; index += 1) kept.push(new Array(1_000_000).fill(1.5));
  return kept.length * 8;
};

export default {
  create(host) {
    const readAll = async (call, path) => {
      const stream = await host.files.read(call.id, path);
      let size = 0;
      for (;;) {
        const chunk = await host.bytes.read(stream, 65536);
        if (chunk.length === 0) return size;
        size += chunk.length;
      }
    };
    const tasks = {
      async hash(call, input) {
        const rows = [];
        let done = 0;
        for (const path of input.selection) {
          host.job.progress(call.id, { itemsDone: done, itemsTotal: input.selection.length, current: nameOf(path) });
          rows.push({ name: nameOf(path), size: await readAll(call, path) });
          done += 1;
        }
        host.job.progress(call.id, { itemsDone: done, itemsTotal: input.selection.length });
        return {
          report: {
            title: "Sizes",
            columns: [
              { id: "name", title: "Name", kind: "text" },
              { id: "size", title: "Size", kind: "number" },
            ],
            rows,
          },
        };
      },
      plan(call, input) {
        const at = input.selection[0];
        return {
          plan: {
            title: "Create from-task",
            operations: [{ tag: "mkdir", val: { path: { rootId: at.rootId, mounts: [], segments: [text("from-task")] } } }],
            conflictPolicy: "skip",
          },
        };
      },
      async ask(call) {
        const answer = await host.job.ask(call.id, {
          title: "Pick",
          message: "Which one?",
          choices: [{ id: "a", label: "A" }, { id: "b", label: "B" }],
        });
        return { report: { columns: [{ id: "choice", title: "Choice", kind: "text" }], rows: [{ choice: answer.choice }] } };
      },
      async kv(call) {
        const runs = ((await host.kv.get(call.id, "user", "runs")) ?? 0) + 1;
        await host.kv.set(call.id, "user", "runs", runs);
        return { report: { columns: [{ id: "runs", title: "Runs", kind: "number" }], rows: [{ runs }] } };
      },
      crash: () => process.exit(3),
      hang: () => {
        for (;;) {}
      },
      async "tell-and-hang"(call) {
        host.job.progress(call.id, { itemsDone: 0, itemsTotal: process.pid });
        await new Promise((sent) => setTimeout(sent, 100));
        for (;;) {}
      },
      pid: () => ({ report: { columns: [{ id: "pid", title: "Pid", kind: "number" }], rows: [{ pid: process.pid }] } }),
      async write() {
        const fs = await import("node:fs");
        fs.writeFileSync(new URL("./out.txt", import.meta.url), "written by a task");
        return {};
      },
      async escape(call) {
        await host.files.stat(call.id, { rootId: "secret", mounts: [], segments: [] });
        return {};
      },
      async net(call, input) {
        const probe = await probeNetwork(nameOf(input.selection[0]));
        return {
          report: {
            columns: [{ id: "fetch", title: "Fetch", kind: "text" }, { id: "connect", title: "Connect", kind: "text" }],
            rows: [probe],
          },
        };
      },
      hog: () => ({
        report: { columns: [{ id: "megabytes", title: "MB", kind: "number" }], rows: [{ megabytes: hog() }] },
      }),
    };
    return {
      lifecycle: {
        hello: () => ({ sdkVersion: "0.1.0", requires: REQUIRES, uses: [] }),
        activate() {},
        deactivate() {},
      },
      commands: {
        async invoke(call, request) {
          const name = request.commandId.slice(request.commandId.indexOf(".") + 1);
          switch (name) {
            case "echo":
              return { tag: "showMessage", val: { level: "info", text: "selected " + request.selection.length } };
            case "pid":
              return { tag: "showMessage", val: { level: "info", text: String(process.pid) } };
            case "crash":
              process.exit(3);
              return { tag: "none" };
            case "hang":
              for (;;) {}
            case "net":
              return { tag: "showMessage", val: { level: "info", text: JSON.stringify(await probeNetwork(nameOf(request.selection[0]))) } };
            case "hog":
              return { tag: "showMessage", val: { level: "info", text: "allocated " + hog() + " MB" } };
            case "write": {
              const fs = await import("node:fs");
              fs.writeFileSync(new URL("./out.txt", import.meta.url), "written by a plugin");
              return { tag: "none" };
            }
            case "plan":
              return {
                tag: "submitPlan",
                val: {
                  title: "Create from-plugin",
                  operations: [{ tag: "mkdir", val: { path: { ...request.cwd, segments: [...request.cwd.segments, text("from-plugin")] } } }],
                  conflictPolicy: "skip",
                },
              };
            default:
              if (name.startsWith("task-")) {
                return { tag: "startTask", val: { taskId: name.slice(5), input: { selection: request.selection }, label: "Test " + name.slice(5) } };
              }
              throw Object.assign(new Error("unknown command " + name), { code: "notFound" });
          }
        },
      },
      columns: {
        compute(call, columnId, entries) {
          return entries.map((entry) => columnId + ":" + entry.kind + ":" + nameOf(entry.path) + ":" + (entry.size ?? "-"));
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

/** Commands every test plugin declares (the core runs only declared commands). */
const COMMANDS = [
  "echo",
  "pid",
  "crash",
  "hang",
  "write",
  "plan",
  "net",
  "hog",
  "task-hash",
  "task-plan",
  "task-ask",
  "task-kv",
  "task-crash",
  "task-hang",
  "task-tell-and-hang",
  "task-pid",
  "task-escape",
  "task-write",
  "task-net",
  "task-hog",
];

/** The runtimes a plugin process test runs its plugin in (the same assertions for both). */
export const TEST_PLUGIN_RUNTIMES = ["js", "wasm"] as const;
export type TestPluginRuntime = (typeof TEST_PLUGIN_RUNTIMES)[number];

const WASM_TEST_PLUGIN = join(import.meta.dirname, "../../../../tooling/wasm-test-plugin/plugin.wasm");

export function writeTestPlugin(
  dir: string,
  id: string,
  options: {
    readonly requires?: readonly string[];
    readonly serverCode?: string;
    readonly fs?: "none" | "read";
    readonly version?: string;
    readonly runtime?: TestPluginRuntime;
    /** The manifest's `permissions.network`; none by default. */
    readonly network?: readonly string[];
  } = {},
): string {
  const wasm = options.runtime === "wasm";
  if (wasm && (options.serverCode !== undefined || options.requires !== undefined)) {
    throw new Error("The WebAssembly test plugin has fixed code and requires nothing");
  }
  const folder = join(dir, id);
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    join(folder, "manifest.json"),
    JSON.stringify({
      id,
      name: id,
      version: options.version ?? "1.0.0",
      sdk: "^0.1.0",
      entry: wasm ? { server: "plugin.wasm", runtime: "wasm" } : { server: "server.js" },
      permissions: { fs: options.fs ?? "read", network: options.network ?? [] },
      contributes: {
        commands: COMMANDS.map((name) => ({ id: `${id}.${name}`, title: name, placements: ["palette"] })),
      },
    }),
  );
  if (wasm) {
    copyFileSync(WASM_TEST_PLUGIN, join(folder, "plugin.wasm"));
  } else {
    writeFileSync(
      join(folder, "server.js"),
      options.serverCode ?? SERVER_CODE.replace("REQUIRES", JSON.stringify(options.requires ?? [])),
    );
  }
  return folder;
}
