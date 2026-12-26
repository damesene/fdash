// Creates the known folder tree the end-to-end suite browses, and clears stored user state, so
// every run starts the same. Run by the Playwright web server command before the server starts.
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { buildScreensPlugin } from "../../tooling/sample-screens/build.mjs";
import { writePageApiPlugin } from "./page-api-plugin.ts";
import { COLON_NAME, RAW_NAME } from "./special-names.ts";
import { writeTagPlugin } from "./tag-plugin.ts";

const [rootArg, configArg, workArg] = process.argv.slice(2);
if (rootArg === undefined || configArg === undefined || workArg === undefined) {
  throw new Error("usage: make-e2e-root.mjs <root folder> <config folder> <work folder>");
}
const root = resolve(rootArg);
const config = resolve(configArg);
const work = resolve(workArg);
// These folders are emptied: never one outside the scratch folder, whatever the arguments say.
const scratch = resolve(import.meta.dirname, "../../.test-tmp") + sep;
for (const folder of [root, config, work]) {
  if (!folder.startsWith(scratch))
    throw new Error(`Refusing to empty a folder outside ${scratch}: ${folder}`);
}
rmSync(root, { recursive: true, force: true });
rmSync(config, { recursive: true, force: true });
mkdirSync(config, { recursive: true });
// The job flows fill the work root themselves.
rmSync(work, { recursive: true, force: true });
mkdirSync(work, { recursive: true });

const file = (path, content = "") => {
  mkdirSync(join(root, path, ".."), { recursive: true });
  writeFileSync(join(root, path), content);
};
file("Movies/Alien (1979).mkv", "0123456789");
file("Movies/Brazil (1985).mkv", "01234");
file("Movies/Casablanca (1942).mkv", "0");
mkdirSync(join(root, "Music"), { recursive: true });
file("Documents/notes.txt", "hello");
file("readme.txt", "fdash end-to-end fixture\n");
file("b2.txt", "two");
file("b10.txt", "ten");
file(COLON_NAME, "colon");
file(".hidden", "hidden");
writeFileSync(Buffer.concat([Buffer.from(`${root}/`), RAW_NAME]), "bytes");
// Making a symlink needs special rights on Windows; an ordinary file takes its place there.
if (process.platform === "win32") file("link to readme", "fdash end-to-end fixture\n");
else symlinkSync("readme.txt", join(root, "link to readme"));

// An installed test plugin (`<config>/plugins/e2e-demo/1.0.0`) for the plugin flows: commands that
// propose a plan (a folder `from-plugin`, `first` and `second`, or `tree` with `leaf` in it, in the folder shown), one that starts a slow task
// reporting its progress in steps, and settings (a greeting and a secret key) that "Greet" reads
// through its runtime and reports (the key only as set or not), and "Name a folder…", which asks
// for the name in a form and then proposes the folder; a details-list column "Name length". Plain JavaScript in the module shape `definePlugin` produces.
const demo = join(config, "plugins", "e2e-demo", "1.0.0");
mkdirSync(demo, { recursive: true });
writeFileSync(
  join(demo, "manifest.json"),
  JSON.stringify({
    id: "e2e-demo",
    name: "E2E demo",
    version: "1.0.0",
    api: "^0.6.0",
    entry: { server: "server.js" },
    activation: [
      "onCommand:e2e-demo.plan",
      "onCommand:e2e-demo.plan-two",
      "onCommand:e2e-demo.plan-tree",
      "onCommand:e2e-demo.slow",
      "onCommand:e2e-demo.greet",
      "onCommand:e2e-demo.name-folder",
      "onColumn:e2e-demo.name-length",
    ],
    contributes: {
      columns: [{ id: "e2e-demo.name-length", title: "Name length", type: "text" }],
      settings: {
        type: "object",
        properties: {
          greeting: { type: "string", title: "Greeting", default: "Hello", minLength: 1 },
          apiKey: { type: "string", title: "API key", secret: true },
        },
      },
      commands: [
        {
          id: "e2e-demo.plan",
          title: "Propose a folder",
          placements: ["contextMenu"],
          when: "targetCount > 0",
        },
        {
          id: "e2e-demo.plan-two",
          title: "Propose two folders",
          placements: ["contextMenu"],
          when: "targetCount > 0",
        },
        {
          id: "e2e-demo.plan-tree",
          title: "Propose a folder tree",
          placements: ["contextMenu"],
          when: "targetCount > 0",
        },
        { id: "e2e-demo.slow", title: "Slow task", placements: ["contextMenu"], when: "targetCount > 0" },
        { id: "e2e-demo.greet", title: "Greet", placements: ["contextMenu"], when: "targetCount > 0" },
        {
          id: "e2e-demo.name-folder",
          title: "Name a folder…",
          placements: ["contextMenu"],
          when: "targetCount > 0",
        },
      ],
    },
  }),
);
writeFileSync(
  join(demo, "server.js"),
  `const text = (val) => ({ tag: "text", val });
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export default {
  create(host) {
    return {
      lifecycle: {
        hello: () => ({ apiVersion: "0.6.0", requires: ["commands", "tasks", "settings.read"], uses: ["forms", "columns"] }),
        activate() {},
        deactivate() {},
      },
      commands: {
        async invoke(call, request) {
          if (request.commandId === "e2e-demo.greet") {
            const settings = await host.settings.get(call.id);
            const key = typeof settings.apiKey === "string" ? "key set" : "no key";
            return { tag: "showMessage", val: { level: "info", text: \`\${settings.greeting ?? "Hello"} (\${key})\` } };
          }
          if (request.commandId === "e2e-demo.slow") {
            return { tag: "startTask", val: { taskId: "slow", input: null, label: "Slow demo task" } };
          }
          const at = request.cwd;
          const mkdir = (...names) => ({
            tag: "mkdir",
            val: { path: { ...at, segments: [...at.segments, ...names.map(text)] } },
          });
          if (request.commandId === "e2e-demo.name-folder") {
            // A form first; its answer runs this command again, with the values.
            if (request.formValues === undefined) {
              return {
                tag: "openForm",
                val: {
                  title: "Name the folder",
                  schema: {
                    type: "object",
                    properties: { name: { type: "string", title: "Folder name", minLength: 1, maxLength: 40 } },
                    required: ["name"],
                  },
                  initialValues: { name: "named" },
                  submitCommand: "e2e-demo.name-folder",
                },
              };
            }
            const name = request.formValues.name;
            return {
              tag: "submitPlan",
              val: { title: \`Create \${name}\`, operations: [mkdir(name)], conflictPolicy: "skip" },
            };
          }
          if (request.commandId === "e2e-demo.plan-two") {
            return {
              tag: "submitPlan",
              val: { title: "Create two folders", operations: [mkdir("first"), mkdir("second")], conflictPolicy: "skip" },
            };
          }
          if (request.commandId === "e2e-demo.plan-tree") {
            // The second folder needs the first.
            const operations = [mkdir("tree"), mkdir("tree", "leaf")];
            return { tag: "submitPlan", val: { title: "Create a tree", operations, conflictPolicy: "skip" } };
          }
          return {
            tag: "submitPlan",
            val: { title: "Create from-plugin", operations: [mkdir("from-plugin")], conflictPolicy: "skip" },
          };
        },
      },
      columns: {
        compute(call, columnId, entries) {
          return entries.map((entry) => {
            const last = entry.path.segments.at(-1);
            return last?.tag === "text" ? \`\${last.val.length} chars\` : null;
          });
        },
      },
      tasks: {
        async run(call) {
          for (let step = 0; step < 4; step += 1) {
            host.job.progress(call.id, { itemsDone: step, itemsTotal: 4 });
            await pause(1000);
          }
          return { report: { title: "Slow demo", columns: [{ id: "steps", title: "Steps", kind: "number" }], rows: [{ steps: 4 }] } };
        },
      },
    };
  },
};
`,
);

// An installed viewer for `.log` files (`<config>/plugins/e2e-logs/1.0.0`): with the built-in text
// viewer it makes two viewers for one file, for the default rule and "Open with…". A page without
// a server entry, speaking frame protocol 2 by hand (every message after `ready` carries the
// token of `init`): it shows the file's name and first bytes, read through a capability URL, and
// hands Escape back to fdash.
const logs = join(config, "plugins", "e2e-logs", "1.0.0");
mkdirSync(join(logs, "ui"), { recursive: true });
writeFileSync(
  join(logs, "manifest.json"),
  JSON.stringify({
    id: "e2e-logs",
    name: "E2E logs",
    version: "1.0.0",
    api: "^0.6.0",
    capabilities: { requires: ["frame.v2"], uses: [] },
    permissions: { fs: "read", network: [] },
    contributes: {
      viewers: [
        {
          id: "e2e-logs.log",
          title: "Log viewer",
          page: "ui/index.html",
          extensions: [".log"],
          mobile: true,
        },
      ],
    },
  }),
);
writeFileSync(
  join(logs, "ui", "index.html"),
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Log viewer</title>
<script src="page.js" defer></script></head><body><h1 id="name">Log viewer</h1><pre id="text" tabindex="0" aria-label="Log"></pre></body></html>
`,
);
writeFileSync(
  join(logs, "ui", "page.js"),
  `const post = (message) => parent.postMessage(message, "*");
let token;
window.addEventListener("message", async (event) => {
  if (event.source !== parent || event.data?.type === undefined) return;
  const message = event.data;
  if (message.type === "init") {
    token = message.token;
    document.getElementById("name").textContent = "Log: " + message.file.displayName;
    post({ type: "rpc.call", token, id: 1, method: "file.url", params: { path: message.file.path } });
  }
  if (message.type === "rpc.result" && message.id === 1) {
    const response = await fetch(message.result.url, { headers: { Range: "bytes=0-99" } });
    document.getElementById("text").textContent = await response.text();
  }
});
window.addEventListener("keydown", (event) => {
  if (event.code === "Escape") post({ type: "key", token, code: "Escape", ctrl: false, alt: false, shift: false, meta: false });
});
document.addEventListener("DOMContentLoaded", () => document.getElementById("text").focus());
post({ type: "ready", protocolVersion: 2 });
`,
);

// An installed plugin with a page for a tab of its own (`<config>/plugins/e2e-board/1.0.0`, ADR-0038),
// speaking the frame protocol by hand: it lists what it was opened with, says what a file call answers,
// counts the Escapes it hears, saves a number as its state and runs the plugin's tasks (ADR-0045).
const board = join(config, "plugins", "e2e-board", "1.0.0");
mkdirSync(join(board, "ui"), { recursive: true });
writeFileSync(
  join(board, "manifest.json"),
  JSON.stringify({
    id: "e2e-board",
    name: "E2E board",
    version: "1.0.0",
    api: "^0.6.0",
    entry: { server: "server.js" },
    capabilities: { requires: ["frame.v2", "frame.tab"], uses: ["frame.state", "frame.drop", "frame.tasks"] },
    permissions: { fs: "read", network: [] },
    contributes: {
      commands: [
        {
          id: "e2e-board.open",
          title: "Open the board",
          placements: ["contextMenu"],
          page: "e2e-board.board",
        },
        { id: "e2e-board.ask", title: "Name a shelf", placements: ["contextMenu"], when: "false" },
      ],
      pages: [{ id: "e2e-board.board", title: "Board", page: "ui/index.html", mobile: true }],
    },
  }),
);
writeFileSync(
  join(board, "server.js"),
  `export default {
  create() {
    return {
      lifecycle: {
        hello: () => ({ apiVersion: "0.6.0", requires: ["tasks", "commands"], uses: ["forms"] }),
        activate() {},
        deactivate() {},
      },
      commands: {
        invoke(call, { formValues }) {
          if (formValues === undefined) {
            const properties = { name: { type: "string", title: "Shelf name" } };
            const schema = { type: "object", properties, required: ["name"] };
            const form = { title: "Name the shelf", schema, initialValues: { name: "from-form" }, submitCommand: "e2e-board.ask" };
            return { tag: "openForm", val: form };
          }
          const segments = ["texts", formValues.name].map((val) => ({ tag: "text", val }));
          const operations = [{ tag: "mkdir", val: { path: { rootId: "work", mounts: [], segments } } }];
          return { tag: "submitPlan", val: { title: "Create from-form", operations, conflictPolicy: "skip" } };
        },
      },
      tasks: {
        run(call, { taskId, input }) {
          if (taskId === "fail") throw new Error("The board has no such shelf");
          const names = [...input.file.segments.slice(0, -1), "from-board"];
          const segments = names.map((val) => ({ tag: "text", val }));
          const path = { rootId: input.file.rootId, mounts: [], segments };
          return { plan: { title: "Create from-board", operations: [{ tag: "mkdir", val: { path } }], conflictPolicy: "skip" } };
        },
      },
    };
  },
};
`,
);
writeFileSync(
  join(board, "ui", "index.html"),
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Board</title>
<script src="page.js" defer></script></head><body><main tabindex="0" aria-label="Board">
<h1>Board</h1><ul id="files" aria-label="Files"></ul><p id="start" role="status" aria-label="Start"></p>
<p id="call" role="note"></p><button id="save">Save</button> <button id="read">Read</button>
<button id="propose">Propose</button> <button id="fail">Fail</button>
<button id="ask">Ask</button> <button id="later">Ask later</button><ul id="jobs" aria-label="Jobs"></ul>
<output id="keys" aria-label="Escapes">0</output></main></body></html>
`,
);
writeFileSync(
  join(board, "ui", "page.js"),
  `const post = (message) => parent.postMessage(message, "*");
const at = (id) => document.getElementById(id);
let token;
let saved = 0;
let first;
let askLater = false;
let appKeys = [];
const list = (files) => at("files").append(...files.map((file) => {
  const item = document.createElement("li");
  item.textContent = file.displayName;
  return item;
}));
window.addEventListener("message", (event) => {
  if (event.source !== parent || event.data?.type === undefined) return;
  const message = event.data;
  if (message.type === "init") {
    ({ token, appKeys } = message);
    saved = message.state?.saved ?? 0;
    first = message.files?.[0];
    list(message.files ?? []);
    at("start").textContent = message.slot + ", files " + (message.files === undefined ? "unknown" : message.files.length) + ", saved " + saved;
  }
  if (message.type === "files.dropped") list(message.files);
  if (message.type === "job.changed") {
    const { jobId, kind, status } = message.job;
    const item = document.getElementById(jobId) ?? document.createElement("li");
    item.id = jobId;
    item.textContent = kind + " " + status;
    at("jobs").append(item);
    if (askLater && status === "succeeded") ask();
  }
  if (message.type === "rpc.error") at("call").textContent = message.error.code;
  if (message.type === "rpc.result") at("call").textContent = "answered";
});
window.addEventListener("keydown", (event) => {
  if (event.code === "Escape") at("keys").textContent = String(Number(at("keys").textContent) + 1);
  // The keys of fdash go back to it, as the SDK does it.
  const { code, ctrlKey: ctrl, altKey: alt, shiftKey: shift, metaKey: meta } = event;
  if (!appKeys.includes((ctrl ? "Ctrl+" : "") + (alt ? "Alt+" : "") + (shift ? "Shift+" : "") + code)) return;
  event.preventDefault();
  post({ type: "key", token, code, ctrl, alt, shift, meta });
});
at("save").addEventListener("click", () => {
  saved += 1;
  post({ type: "rpc.call", token, id: 1, method: "state.save", params: { state: { saved } } });
});
at("read").addEventListener("click", () =>
  post({ type: "rpc.call", token, id: 2, method: "file.url", params: { path: first.path } }));
const start = (taskId, title) =>
  post({ type: "rpc.call", token, id: 3, method: "task.start", params: { taskId, input: { file: first.path }, title } });
at("propose").addEventListener("click", () => start("propose", "Looking for a shelf"));
at("fail").addEventListener("click", () => start("fail", "Failing on purpose"));
const ask = () =>
  post({ type: "rpc.call", token, id: 4, method: "invokeCommand", params: { commandId: "e2e-board.ask" } });
at("ask").addEventListener("click", ask);
// By itself, once a task has ended.
at("later").addEventListener("click", () => {
  askLater = true;
  start("propose", "Looking for a shelf");
});
post({ type: "ready", protocolVersion: 2 });
`,
);

// An installed plugin whose page makes the calls a test tells it (`<config>/plugins/e2e-api/1.0.0`).
writePageApiPlugin(config);

// The sample screens that fdash draws from a description (`tooling/sample-screens`), offered for `.screens` files.
await buildScreensPlugin(
  join(config, "plugins", "sample-screens", "1.0.0"),
  "targetExtensions in ['.screens']",
);

// An installed plugin that proposes edits of the invented songs a test writes (`<config>/plugins/e2e-tags/1.0.0`).
writeTagPlugin(config);
