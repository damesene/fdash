import { readdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { StagedPluginSchema } from "@fdash-app/contracts";
import { beforeAll, describe, expect, it } from "vitest";
import { useTestedCore } from "../harness/core.ts";
import { type BuiltTemplate, buildTemplate } from "../harness/plugin-template.ts";
import { pluginOf, reportOf, runCommand, sendCommand } from "../harness/plugins.ts";
import { CSRF, change, inMedia, jobIn, refusal, succeeded } from "../harness/requests.ts";

const filesBelow = async (folder: string) =>
  (await readdir(folder, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) =>
      join(entry.parentPath, entry.name)
        .slice(folder.length + 1)
        .replaceAll("\\", "/"),
    )
    .sort();

/** What an author ships: the plugin template against the SDK as published, installed over the API. */
describe("a plugin made from the template", { timeout: 60_000 }, () => {
  const core = useTestedCore({ shipped: true });
  let built: BuiltTemplate | undefined;
  beforeAll(async () => {
    built = await buildTemplate(dirname(core().media));
  }, 240_000);
  const template = () => {
    if (built === undefined) throw new Error("The template was not built");
    return built;
  };

  it("gets an SDK with its entries and only its published files", async () => {
    const { sdk } = template();
    const manifest = JSON.parse(await readFile(join(sdk, "package.json"), "utf8")) as {
      version: string;
      exports: object;
    };
    expect(manifest).toMatchObject({
      license: "Apache-2.0",
      // Nothing but the contracts at its own version.
      dependencies: { "@fdash-app/contracts": manifest.version },
    });
    expect(Object.keys(manifest.exports)).toEqual([
      "./server",
      "./web",
      "./screen",
      "./testing",
      "./page/fdash-theme.js",
      "./page/fdash-page.css",
      "./vite",
    ]);
    // Each entry leads to files that were published.
    const targets = Object.values(manifest.exports).flatMap((target) =>
      typeof target === "string" ? [target] : Object.values(target as Record<string, string>),
    );
    expect(await filesBelow(sdk)).toEqual(
      expect.arrayContaining(["dist/screen.js", "dist/screen.d.ts", ...targets.map((path) => path.slice(2))]),
    );
    // The condition that leads to the sources of the repository.
    expect(JSON.stringify(manifest.exports)).not.toContain("@fdash-app/source");
    expect(await filesBelow(join(sdk, "page"))).toEqual(["fdash-page.css", "fdash-theme.js"]);
    expect(await filesBelow(join(sdk, "vite"))).toEqual(["index.d.ts", "index.js"]);
    expect((await filesBelow(join(sdk, "dist"))).filter((file) => file.endsWith(".test.js"))).toEqual([]);
  });

  it("is installed over the API, works after a restart and is removed by the next one", async () => {
    const { packageFile } = template();
    const uploaded = await core().request(`/plugins?name=${basename(packageFile)}`, {
      method: "POST",
      headers: { ...CSRF, "content-type": "application/octet-stream" },
      body: await readFile(packageFile),
    });
    const answer = await uploaded.text();
    expect(uploaded.status, answer).toBe(200);
    const { token, plugin } = StagedPluginSchema.parse(JSON.parse(answer));
    expect(plugin).toMatchObject({ id: "word-count", permissions: { fs: "read", network: [] } });
    expect(await pluginOf(core(), "word-count")).toBeUndefined();
    expect((await change(core(), "POST", `/plugins/staged/${token}/confirm`)).status).toBe(200);

    await restart();
    expect(await pluginOf(core(), "word-count")).toMatchObject({
      status: "enabled",
      version: plugin.version,
    });
    const folder = join(core().config, "plugins/word-count", plugin.version);
    expect(await filesBelow(folder)).toEqual([
      "LICENSE",
      "README.md",
      "dist/server.js",
      "dist/ui/THIRD-PARTY-LICENSES.md",
      expect.stringMatching(/^dist\/ui\/assets\/index-[\w-]+\.js$/),
      "dist/ui/fdash-page.css",
      "dist/ui/fdash-theme.js",
      "dist/ui/index.html",
      "icons/count.svg",
      "manifest.json",
    ]);

    // Its command in its own process, its task in a job, its page in the browser.
    const idle = await runCommand(core(), "message", "word-count.count");
    expect(idle).toMatchObject({ level: "info", text: "Select the text files to count first." });
    await writeFile(join(core().media, "a.txt"), "one two\nthree\n");
    const { job } = await runCommand(core(), "task", "word-count.count", [inMedia("a.txt")]);
    const done = await jobIn(core(), job.id, "succeeded", "failed");
    succeeded(done);
    expect((await reportOf(core(), done.id)).rows).toEqual([expect.objectContaining({ words: 3 })]);
    const page = await core().request(`/plugins/word-count/${plugin.version}/assets/dist/ui/index.html`);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("fdash-theme.js");

    const remove = () => change(core(), "DELETE", "/plugins/word-count?deleteData=true");
    expect((await remove()).status).toBe(200);
    expect((await pluginOf(core(), "word-count"))?.pending).toMatchObject({ kind: "remove" });
    expect((await change(core(), "DELETE", "/plugins/word-count/pending")).ok).toBe(true);
    expect((await pluginOf(core(), "word-count"))?.pending).toBeUndefined();
    expect((await remove()).status).toBe(200);
    expect((await sendCommand(core(), "word-count.count")).status).toBe(200);
    await restart();
    expect(await pluginOf(core(), "word-count")).toBeUndefined();
    await refusal(await sendCommand(core(), "word-count.count"), 404, "NOT_FOUND");
    expect(await readdir(join(core().config, "plugins"))).not.toContain("word-count");
  });

  /** As the notice of the web app offers it. */
  async function restart(): Promise<void> {
    expect((await change(core(), "POST", "/system/restart", { mode: "now" })).status).toBe(200);
    expect(await core().ended()).toBe(75);
    await core().startAgain();
  }
});
