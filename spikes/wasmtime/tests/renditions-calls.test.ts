import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import type { PluginModule } from "../../../packages/contracts/src/index.ts";
import { caller, runtime } from "../../../plugins/archive-zip/src/test-support/fake-host.ts";
import { boundedStreams, fail } from "./bounded-streams.ts";
import { endProcesses, processPlugin } from "./process-plugin.ts";
import { type Pictures, pictures } from "./renditions-pictures.ts";

/**
 * Renditions side by side: one whose file comes slowly holds up no other. fdash asks each plugin for one at a time
 * (`RenditionRenderer`), so the memory of several at once is not its concern.
 */
const COMPONENT = fileURLToPath(
  new URL("../../../.test-tmp/plugin-zip/plugins/renditions/dist/server.wasm", import.meta.url),
);
/** As built (`pnpm build`): only the build puts the codecs in. */
const { default: javascript } = (await import("../../../plugins/renditions/dist/server.js")) as {
  default: PluginModule;
};
const made: Pictures = await pictures();
const SLOW = 99;

describe.each([
  ["JavaScript", javascript],
  ["wasmtime", processPlugin(COMPONENT)],
] as const)("the renditions plugin in %s", { timeout: 60_000 }, (_name, plugin: PluginModule) => {
  afterAll(endProcesses);

  it("draws every picture while the file of another one waits", async () => {
    const bytes = boundedStreams();
    const files = Object.values(made);
    let go: () => void = () => undefined;
    const until = new Promise<void>((resolve) => {
      go = resolve;
    });
    const fileOf = (mount: number) => files[mount % SLOW] ?? fail(`no file ${mount}`);
    const source = {
      read: async (_call: number, mount: number, offset: number, length: number) => {
        const stream = await bytes.open();
        void (async () => {
          if (mount === SLOW) await until;
          await bytes.write(stream, fileOf(mount).subarray(offset, offset + length));
          await bytes.finish(stream);
        })();
        return stream;
      },
    };
    const host = { bytes, source, log: { write: () => undefined } };
    const { renditions } = plugin.create(host as unknown as Parameters<PluginModule["create"]>[0], runtime);
    if (renditions === undefined) fail("the plugin has no renditions");
    const render = async (mount: number) => {
      const drawn = await renditions.render(
        { id: mount + 1, caller },
        {
          renditionId: "image",
          source: mount,
          sourceName: { tag: "text", val: "a" },
          sourceSize: fileOf(mount).length,
          maxEdge: 64,
          formats: ["webp"],
        },
      );
      const pieces: Uint8Array[] = [];
      for (let piece = await bytes.read(drawn.bytes); piece.length > 0; piece = await bytes.read(drawn.bytes))
        pieces.push(piece);
      return { width: drawn.width, height: drawn.height, webp: Buffer.concat(pieces) };
    };
    let ended = false;
    const slow = render(SLOW).then((drawn) => {
      ended = true;
      return drawn;
    });
    const others = await Promise.all(files.map((_file, mount) => render(mount)));
    for (const drawn of others) {
      expect(drawn).toMatchObject({ width: 64, height: 43 });
      expect(drawn.webp.subarray(8, 12).toString()).toBe("WEBP");
    }
    expect(ended).toBe(false);
    go();
    // The same file as the first, so the same picture: no call has mixed with another.
    expect(await slow).toEqual(others[0]);
  });
});
