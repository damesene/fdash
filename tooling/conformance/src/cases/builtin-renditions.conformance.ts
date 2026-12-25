import { appendFile, cp, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { addRenditionsPlugin, makePicture } from "../harness/builtin-renditions.ts";
import { type CoreFolders, type TestedCore, useTestedCore } from "../harness/core.ts";
import { hintOf, readRendition } from "../harness/renditions.ts";
import { refusal } from "../harness/requests.ts";

/** The rendition of the file and what the core knows of it then. */
async function rendered(core: TestedCore, name: string, edge: number) {
  const { token } = (await hintOf(core, name, { edge })) ?? {};
  const response = await readRendition(core, token);
  const bytes = Buffer.from(await response.arrayBuffer());
  expect(response.status, bytes.toString("latin1", 0, 300)).toBe(200);
  return {
    type: response.headers.get("content-type"),
    size: response.headers.get("x-fdash-rendition-size"),
    signature: bytes.toString("latin1", 8, 12),
    bytes,
    hint: await hintOf(core, name, { edge }),
  };
}

const WEBP = { type: "image/webp", signature: "WEBP" };

describe.each(["Rust", "JavaScript"] as const)(
  "the renditions plugin of fdash in %s",
  { timeout: 60_000 },
  (form) => {
    const core = useTestedCore({
      plugins: true,
      shipped: true,
      async prepare({ plugins, media }) {
        await addRenditionsPlugin(plugins, form);
        const photo = await makePicture(1600, 1200, ".jpg");
        await writeFile(join(media, "photo.jpg"), photo);
        await writeFile(join(media, "drawing.png"), await makePicture(300, 600, ".png"));
        // The header of the photo up to its scan, then garbage: the header reads, decoding fails.
        const scan = photo.findIndex((byte, at) => byte === 0xff && photo[at + 1] === 0xda);
        await writeFile(join(media, "broken.jpg"), photo.slice(0, scan + 2_000).fill(0x55, scan));
      },
    });

    it("makes small pictures with a placeholder and the size of the original", async () => {
      const photo = await rendered(core(), "photo.jpg", 256);
      expect(photo).toMatchObject({ ...WEBP, size: "256x192" });
      expect(photo.hint).toMatchObject({
        state: "ready",
        placeholder: { format: "thumbhash" },
        pixelSize: { width: 1600, height: 1200 },
      });
      const drawing = await rendered(core(), "drawing.png", 128);
      expect(drawing).toMatchObject({ ...WEBP, size: "64x128" });
      expect(drawing.hint).toMatchObject({ pixelSize: { width: 300, height: 600 } });
      expect((await rendered(core(), "photo.jpg", 256)).bytes.equals(photo.bytes)).toBe(true);
    });

    it("remembers a picture it cannot decode and makes the next one", async () => {
      const { token } = (await hintOf(core(), "broken.jpg", { edge: 256 })) ?? {};
      await refusal(await readRendition(core(), token), 501, "UNSUPPORTED");
      expect((await hintOf(core(), "broken.jpg", { edge: 256 }))?.state).toBe("failed");
      expect(await rendered(core(), "photo.jpg", 128)).toMatchObject({ ...WEBP, size: "128x96" });
    });
  },
);

/**
 * Worker threads leave Node's permission model, so only the plugin `renditions` as it was when the core
 * started may start them (ADR-0034). The plugin `threads` of the suite asks for them and tells what it got.
 */
describe("worker threads", { timeout: 60_000 }, () => {
  /** Gives the core `threads` under its own name and, laid out as the plugin of fdash, as `renditions`. */
  async function prepare({ plugins, media }: CoreFolders): Promise<void> {
    const [own, builtin] = [join(plugins, "threads"), join(plugins, "renditions")];
    await cp(join(own, "server.js"), join(builtin, "dist/server.js"));
    const manifest = (await readFile(join(own, "manifest.json"), "utf8"))
      .replaceAll("threads", "renditions")
      .replace("wasm.renditions", "wasm.threads")
      .replace("server.js", "dist/server.js");
    await writeFile(join(builtin, "manifest.json"), manifest);
    for (const name of ["a.threads", "a.renditions"]) await writeFile(join(media, name), "x");
  }
  const toldBy = async (core: TestedCore, plugin: string) =>
    (await rendered(core, `a.${plugin}`, 128)).hint?.placeholder?.value;

  describe("with the package the core started with", () => {
    const core = useTestedCore({ plugins: true, prepare });

    it("are for the plugin of fdash alone, whatever another one asks", async () => {
      expect(await toldBy(core(), "renditions")).toBe("allowed=true offered=true started=true");
      expect(await toldBy(core(), "threads")).toBe("allowed=false offered=false started=false");
    });
  });

  describe("with a package changed since", () => {
    let folder = "";
    const core = useTestedCore({
      plugins: true,
      prepare: async (folders) => {
        await prepare(folders);
        folder = join(folders.plugins, "renditions");
      },
    });
    beforeAll(() => appendFile(join(folder, "dist/server.js"), "\n// changed\n"));

    it("are for nobody", async () => {
      expect(await toldBy(core(), "renditions")).toBe("allowed=false offered=false started=false");
    });
  });

  describe("without them", () => {
    let folder = "";
    const core = useTestedCore({
      plugins: true,
      async prepare({ plugins, media }) {
        await addRenditionsPlugin(plugins, "JavaScript");
        await writeFile(join(media, "photo.jpg"), await makePicture(1600, 1200, ".jpg"));
        folder = join(plugins, "renditions");
      },
    });
    beforeAll(() => appendFile(join(folder, "dist/server.js"), "\n// changed\n"));

    it("the plugin of fdash in JavaScript makes small pictures too", async () => {
      expect(await rendered(core(), "photo.jpg", 128)).toMatchObject({ ...WEBP, size: "128x96" });
    });
  });
});
