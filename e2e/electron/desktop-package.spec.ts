import { spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { expect, test } from "@playwright/test";
import {
  corePids,
  DESKTOP_ROOT,
  desktopExecutable,
  desktopLog,
  launchDesktopApp,
  nodeFusesOff,
  prepareDesktopTree,
} from "../fixtures/desktop-app.ts";
import { processTree, programsStartedBy, stillRunning } from "../fixtures/desktop-processes.ts";
import { FdashApp } from "../pages/fdash-app.ts";

/**
 * What only a packaged app has (ADR-0041): a Node of its own for the plugins in JavaScript, and an
 * executable that is none. The conformance suite's intruder tries that Node (`--packaged`, docs/testing.md).
 * `playwright.electron.config.ts` leaves this file out for the app of the repository.
 */
function packagedApp(): { readonly executable: string; readonly resources: string } {
  const executable = desktopExecutable(test.info().config.metadata);
  if (executable === undefined) throw new Error("Not a packaged app");
  return { executable, resources: resolve(dirname(executable), "resources") };
}

/** A plugin in JavaScript, as one from outside is installed: a command that answers with a message. */
const EXTERNAL = {
  "manifest.json": JSON.stringify({
    id: "e2e-node",
    name: "E2E Node",
    version: "1.0.0",
    api: "^0.6.0",
    entry: { server: "server.js" },
    capabilities: { requires: ["commands"], uses: [] },
    activation: ["onCommand:e2e-node.greet"],
    permissions: { fs: "none", network: [] },
    contributes: {
      commands: [{ id: "e2e-node.greet", title: "Greet from Node", placements: ["contextMenu"] }],
    },
  }),
  "server.js": `export default {
  create: () => ({
    lifecycle: {
      hello: () => ({ apiVersion: "0.6.0", requires: ["commands"], uses: [] }),
      activate: () => undefined,
      deactivate: () => undefined,
    },
    commands: { invoke: () => ({ tag: "showMessage", val: { level: "info", text: "Greetings" } }) },
  }),
};
`,
};

test("runs a plugin in JavaScript on its own Node, and starts no Node for a plugin of fdash", async () => {
  const { executable, resources } = packagedApp();
  const { dataDir } = prepareDesktopTree();
  // An installed plugin is a folder named after its version in one named after its id.
  const folder = join(dataDir, "core", "plugins", "e2e-node", "1.0.0");
  mkdirSync(folder, { recursive: true });
  for (const [name, content] of Object.entries(EXTERNAL)) writeFileSync(join(folder, name), content);
  const program = (part: string, name: string) =>
    join(resources, part, process.platform === "win32" ? `${name}.exe` : name);
  // A worker, the compiler and a plugin in WebAssembly are the core's own executable in another role.
  const own = program("core", "fdash-server");

  const { app: electron, page } = await launchDesktopApp(dataDir, executable);
  try {
    const app = new FdashApp(page);
    await expect(app.left.row("big")).toBeVisible({ timeout: 30_000 });
    await app.left.goTo("/work/docs");
    await app.left.click("readme.txt");
    await app.left.list.press("Shift+F10");
    await app.menus.choose("File actions", "Pack into zip…");
    await app.plugins.fillField("Pack into zip", "Archive name", "bundle");
    await app.plugins.confirmForm("Pack into zip");
    await app.plugins.runPlan("Pack into a zip archive");
    await expect(app.left.row("bundle.zip")).toBeVisible();
    const [core = 0] = corePids(dataDir);
    // The process of the plugin stays for its next call. Polled: the worker of the job may be ending just now.
    await expect.poll(() => programsStartedBy(core), { timeout: 20_000 }).toEqual([own]);

    await app.left.click("readme.txt");
    await app.left.list.press("Shift+F10");
    await app.menus.choose("File actions", "Greet from Node");
    await app.messages.expectInfo("Greetings");
    const programs = () => new Set(programsStartedBy(core));
    await expect.poll(programs, { timeout: 20_000 }).toEqual(new Set([own, program("node", "node")]));
  } finally {
    await electron.close();
  }
});

test("its executable is no Node", async () => {
  const { executable } = packagedApp();
  expect(await nodeFusesOff(executable)).toEqual(["RunAsNode", "EnableNodeOptionsEnvironmentVariable"]);

  // Asked to be Node it is the app all the same, and the script does not run.
  const { dataDir } = prepareDesktopTree();
  const marker = join(DESKTOP_ROOT, "ran-as-node");
  const script = `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "")`;
  const child = spawn(executable, ["-e", script, "--no-sandbox", `--fdash-data-dir=${dataDir}`], {
    // biome-ignore lint/style/noProcessEnv: the app needs the display and the system's variables of this process.
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    stdio: "ignore",
  });
  try {
    const log = join(dataDir, "logs", "fdash.log");
    await expect.poll(() => existsSync(log) && corePids(dataDir).length, { timeout: 30_000 }).toBe(1);
    expect(desktopLog(dataDir)[0]?.msg).toBe("fdash desktop starting");
    expect(existsSync(marker)).toBe(false);
  } finally {
    const processes = processTree(child.pid ?? 0);
    child.kill("SIGKILL");
    // The next test empties the folder they write to.
    await expect.poll(() => stillRunning(processes), { timeout: 20_000 }).toEqual([]);
  }
});
