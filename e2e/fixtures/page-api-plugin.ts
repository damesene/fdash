import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** The viewer `Page API viewer` of `.api` files, the page `Page API` of a tab, and what they ask the server code. */
const MANIFEST = {
  id: "e2e-api",
  name: "E2E page API",
  version: "1.0.0",
  api: "^0.6.0",
  entry: { server: "server.js" },
  capabilities: {
    requires: ["frame.v2", "frame.tab"],
    uses: [
      ...["frame.viewer.showing", "frame.renditions", "frame.settings", "frame.state", "frame.drop"],
      ...["frame.settings.set", "frame.tasks", "frame.kv"],
    ],
  },
  permissions: { fs: "read", network: [] },
  contributes: {
    commands: [
      {
        id: "e2e-api.open",
        title: "Open the page API",
        placements: ["contextMenu"],
        when: "targetExtensions in ['.api']",
        page: "e2e-api.page",
      },
      { id: "e2e-api.say", title: "Say something", placements: ["contextMenu"], when: "false" },
    ],
    viewers: [
      {
        id: "e2e-api.viewer",
        title: "Page API viewer",
        page: "ui/index.html",
        extensions: [".api"],
        mobile: false,
      },
    ],
    pages: [{ id: "e2e-api.page", title: "Page API", page: "ui/index.html", mobile: false }],
    settings: {
      type: "object",
      properties: {
        greeting: { type: "string", title: "Greeting", default: "Hello" },
        key: { type: "string", title: "Key", secret: true },
      },
    },
  },
};

const SERVER = `export default {
  create(host) {
    return {
      lifecycle: {
        hello: () => ({ apiVersion: "0.6.0", requires: ["tasks", "commands"], uses: [] }),
        activate() {},
        deactivate() {},
      },
      commands: { invoke: () => ({ tag: "showMessage", val: { level: "info", text: "Said by the command" } }) },
      tasks: {
        // "wait" asks a question nobody answers, so that it runs until it is cancelled.
        async run(call, { taskId }) {
          if (taskId === "wait") {
            await host.job.ask(call.id, { title: "Go on?", message: "", choices: [{ id: "yes", label: "Yes" }] });
          }
          return { report: { columns: [{ id: "n", title: "N", kind: "number" }], rows: [{ n: 1 }] } };
        },
      },
    };
  },
};
`;

const HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Page API</title>
<script src="page.js" defer></script></head>
<body><main tabindex="0" aria-label="Page API"><h1>Page API</h1></main></body></html>
`;

/** Speaks the frame protocol by hand and does nothing by itself: the test tells it what to send (`e2e/pages/page-api.ts`). */
const PAGE = `const waiting = new Map();
const heard = [];
let token;
const send = (message) => parent.postMessage({ ...message, token }, "*");
window.addEventListener("message", (event) => {
  if (event.source !== parent || event.data?.type === undefined) return;
  const message = event.data;
  heard.push(message);
  if (message.type === "init") ({ token } = message);
  if (message.type === "rpc.result" || message.type === "rpc.error") waiting.get(message.id)?.(message);
});
window.pageApi = {
  heard,
  send,
  call(method, params) {
    const id = waiting.size + 1;
    return new Promise((answered) => {
      waiting.set(id, answered);
      send({ type: "rpc.call", id, method, params });
    });
  },
  async read(url) {
    const response = await fetch(url);
    return { status: response.status, type: response.headers.get("content-type"), text: await response.text() };
  },
};
parent.postMessage({ type: "ready", protocolVersion: 2 }, "*");
`;

/** Installs the plugin of `desktop-page-api.spec.ts` (`<config>/plugins/e2e-api/1.0.0`). */
export function writePageApiPlugin(config: string): void {
  const folder = join(config, "plugins", "e2e-api", "1.0.0");
  mkdirSync(join(folder, "ui"), { recursive: true });
  writeFileSync(join(folder, "manifest.json"), JSON.stringify(MANIFEST));
  writeFileSync(join(folder, "server.js"), SERVER);
  writeFileSync(join(folder, "ui", "index.html"), HTML);
  writeFileSync(join(folder, "ui", "page.js"), PAGE);
}
