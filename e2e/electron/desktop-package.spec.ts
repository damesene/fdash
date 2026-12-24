import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import {
  corePids,
  DESKTOP_ROOT,
  desktopExecutable,
  desktopLog,
  launchDesktopApp,
  nodeFusesOff,
  prepareDesktopTree,
  rustPackage,
} from "../fixtures/desktop-app.ts";
import { processTree, programsStartedBy, stillRunning } from "../fixtures/desktop-processes.ts";
import { FdashApp } from "../pages/fdash-app.ts";

/**
 * What only a packaged app with the Rust core has (ADR-0041): a Node of its own for the plugins, and an executable
 * that is none. The conformance suite's intruder tries that Node (`--packaged`, docs/testing.md).
 * `playwright.electron.config.ts` leaves this file out for any other app.
 */
function packagedApp(): { readonly executable: string; readonly resources: string } {
  const executable = desktopExecutable(test.info().config.metadata);
  const resources = rustPackage(executable);
  if (executable === undefined || resources === undefined)
    throw new Error("Not a package with the Rust core");
  return { executable, resources };
}

test("runs plugins on its own Node", async () => {
  const { executable, resources } = packagedApp();
  const { dataDir } = prepareDesktopTree();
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
    const node = join(resources, "node", process.platform === "win32" ? "node.exe" : "node");
    // Polled: the worker of the job may still be ending.
    await expect.poll(() => programsStartedBy(core), { timeout: 20_000 }).toEqual([node]);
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
