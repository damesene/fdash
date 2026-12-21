// Creates the known folder tree the end-to-end suite browses, and clears stored user state, so
// every run starts the same. Run by the Playwright web server command before the server starts.
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const [rootArg, configArg, workArg] = process.argv.slice(2);
if (rootArg === undefined || configArg === undefined || workArg === undefined) {
  throw new Error("usage: make-e2e-root.mjs <root folder> <config folder> <work folder>");
}
const root = resolve(rootArg);
const config = resolve(configArg);
rmSync(root, { recursive: true, force: true });
rmSync(config, { recursive: true, force: true });
mkdirSync(config, { recursive: true });
// The job flows fill the work root themselves.
rmSync(resolve(workArg), { recursive: true, force: true });
mkdirSync(resolve(workArg), { recursive: true });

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
file("colon: name.txt", "colon");
file(".hidden", "hidden");
writeFileSync(
  Buffer.concat([Buffer.from(`${root}/`), Buffer.from([0x62, 0x61, 0x64, 0xff, 0x2e, 0x74, 0x78, 0x74])]),
  "bytes",
);
symlinkSync("readme.txt", join(root, "link to readme"));

// An installed test plugin (`<config>/plugins/e2e-demo/1.0.0`) for the plugin flows: a command that
// proposes a plan (a folder `from-plugin` in the folder shown) and one that starts a slow task
// reporting its progress in steps. Plain JavaScript in the module shape `definePlugin` produces.
const demo = join(config, "plugins", "e2e-demo", "1.0.0");
mkdirSync(demo, { recursive: true });
writeFileSync(
  join(demo, "manifest.json"),
  JSON.stringify({
    id: "e2e-demo",
    name: "E2E demo",
    version: "1.0.0",
    sdk: "^0.1.0",
    entry: { server: "server.js" },
    activation: ["onCommand:e2e-demo.plan", "onCommand:e2e-demo.slow"],
    contributes: {
      commands: [
        {
          id: "e2e-demo.plan",
          title: "Propose a folder",
          placements: ["contextMenu"],
          when: "targetCount > 0",
        },
        { id: "e2e-demo.slow", title: "Slow task", placements: ["contextMenu"], when: "targetCount > 0" },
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
        hello: () => ({ sdkVersion: "0.1.0", requires: ["commands", "tasks"], uses: [] }),
        activate() {},
        deactivate() {},
      },
      commands: {
        invoke(call, request) {
          if (request.commandId === "e2e-demo.slow") {
            return { tag: "startTask", val: { taskId: "slow", input: null, label: "Slow demo task" } };
          }
          const at = request.cwd;
          return {
            tag: "submitPlan",
            val: {
              title: "Create from-plugin",
              operations: [{ tag: "mkdir", val: { path: { ...at, segments: [...at.segments, text("from-plugin")] } } }],
              conflictPolicy: "skip",
            },
          };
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
