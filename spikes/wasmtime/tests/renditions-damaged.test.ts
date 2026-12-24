import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PluginModule } from "../../../packages/contracts/src/index.ts";
import { createPluginHarness, type PluginHarness } from "../../../packages/plugin-sdk/src/testing.ts";
import { readImageHeader } from "../../../plugins/renditions/src/image-header.ts";
import { exif, jpeg, png, webp } from "../../../plugins/renditions/src/test-images.ts";
import { fail } from "./bounded-streams.ts";
import { damage } from "./damage.ts";
import { endProcesses, processPlugin } from "./process-plugin.ts";
import { imageHeader } from "./renditions-parts.ts";
import { type Pictures, pictures } from "./renditions-pictures.ts";

/** Damaged and hostile pictures: both plugins read the same from a header, and none ends the process of the one in Rust. */
const COMPONENT = fileURLToPath(
  new URL("../../../.test-tmp/plugin-zip/plugins/renditions/dist/server.wasm", import.meta.url),
);
/** As built (`pnpm build`): only the build puts the codecs in. */
const JAVASCRIPT = "../../../plugins/renditions/dist/server.js";
const HEADERS = 20_000;
const ROUNDS = 400;

const outcome = async (h: PluginHarness, picture: Uint8Array) => {
  try {
    const made = await h.render("image", picture, { maxEdge: 64 });
    return { width: made.width, height: made.height, sourceSize: made.sourceSize };
  } catch (error) {
    return { code: (error as { code?: string }).code };
  }
};

it("reads the same from damaged headers", () => {
  const heads = [
    jpeg(4000, 3000, [exif(6, jpeg(160, 120))]),
    jpeg(300, 200, [exif(3)]),
    png(640, 480),
    webp("VP8 ", 1000, 700),
    webp("VP8L", 1000, 700),
    webp("VP8X", 1000, 700),
  ];
  for (let round = 0; round < HEADERS; round++) {
    const head = damage(heads[round % heads.length] ?? fail("no picture"), round);
    const found = readImageHeader(head);
    // The JavaScript reads bytes after the end as zeros. Where it needed them, the picture is refused at once in Rust.
    const continued = readImageHeader(Uint8Array.from([...head, ...Array<number>(16).fill(0xff)]));
    const whole = JSON.stringify(found) === JSON.stringify(continued);
    expect(imageHeader.readImageHeader(head), `round ${round}: ${head.join(" ")}`).toEqual(
      whole ? found : undefined,
    );
  }
});

describe("the renditions plugin", { timeout: 170_000 }, () => {
  let made: Pictures;
  beforeAll(async () => {
    made = await pictures();
  });
  afterAll(endProcesses);

  it("refuses or draws every damaged picture and goes on", async () => {
    const start = (plugin: PluginModule) => createPluginHarness(plugin, { capabilities: ["renditions"] });
    const { default: javascript } = (await import(JAVASCRIPT)) as { default: PluginModule };
    const [old, wasm] = [start(javascript), start(processPlugin(COMPONENT))];
    await old.hello();
    await wasm.hello();
    const all = Object.entries(made);
    let other = 0;
    for (let round = 0; round < ROUNDS; round++) {
      const [name, picture] = all[round % all.length] ?? fail("no picture");
      const damaged = damage(picture, round);
      const [before, after] = [await outcome(old, damaged), await outcome(wasm, damaged)];
      // A picture is drawn, or it is refused as one that fdash need not try again.
      if ("code" in after)
        expect(["invalidInput", "unsupported"], `${name}, round ${round}`).toContain(after.code);
      if ("code" in before === "code" in after) expect(after, `${name}, round ${round}`).toEqual(before);
      else other++;
    }
    // Other decoders give up at other places, in both directions; most pictures end the same.
    expect(other).toBeLessThan(ROUNDS / 5);
    for (const [name, picture] of all)
      expect(await outcome(wasm, picture), name).toEqual(await outcome(old, picture));
  });
});
