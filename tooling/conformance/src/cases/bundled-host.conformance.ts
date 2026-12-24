import { describe, expect, it } from "vitest";
import { useTestedCore } from "../harness/core.ts";
import { addPlugin, PLUGIN_RUNTIMES, runCommand } from "../harness/plugins.ts";
import { inMedia } from "../harness/requests.ts";

/**
 * The plugin host as it ships, one bundle that may read its own folder and the plugin's: a lookup that still
 * needs the repository or its `node_modules` fails here.
 */
describe("the shipped application", { timeout: 60_000 }, () => {
  const core = useTestedCore({
    plugins: true,
    shipped: true,
    // Without a cache of its own a WebAssembly plugin takes a while to load.
    settings: { plugins: { callTimeoutSeconds: 20 } },
    async prepare({ plugins }) {
      for (const runtime of PLUGIN_RUNTIMES) await addPlugin(plugins, `shipped-${runtime}`, runtime);
    },
  });

  it.each(PLUGIN_RUNTIMES)("runs a plugin in %s", async (runtime) => {
    const { text } = await runCommand(core(), "message", `shipped-${runtime}.echo`, [inMedia("a")]);
    expect(text).toBe("selected 1");
  });
});
