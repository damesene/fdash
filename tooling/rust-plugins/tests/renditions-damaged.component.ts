import { createPluginHarness, type PluginHarness } from "@fdash-app/plugin-sdk/testing";
import { afterAll, describe, expect, it } from "vitest";
import { fail } from "./bounded-streams.ts";
import { componentPlugin } from "./component-plugin.ts";
import { damage } from "./damage.ts";
import recorded from "./recorded/renditions-damaged.json" with { type: "json" };
import { recordedAnswers, recordedInput } from "./recorded-answers.ts";
import { readImageHeader } from "./renditions/parts.ts";
import { exif, jpeg, png, webp } from "./renditions/test-images.ts";
import { endProcesses } from "./server-process.ts";

/**
 * Damaged and hostile pictures, against what the first form of the plugin in JavaScript made of them
 * (`recorded-answers.ts`). Of a damaged header the code that reads headers, called alone, tells exactly the same. A
 * damaged picture is drawn or refused by other decoders than then, so a part of them may end the other way; none ends
 * the process.
 */
const HEADERS = 20_000;
const ROUNDS = 400;

const outcome = async (h: PluginHarness, picture: Uint8Array) => {
  try {
    const made = await h.render("image", picture, { maxEdge: 64 });
    return `${made.width}x${made.height} of ${made.sourceSize?.width}x${made.sourceSize?.height}`;
  } catch (error) {
    return String((error as { code?: string }).code);
  }
};

const drawn = (result: string) => result.includes(" of ");

it("reads the same from damaged headers", async () => {
  const before = await recordedAnswers<string>("damaged-headers.json");
  const heads = [
    jpeg(4000, 3000, [exif(6, jpeg(160, 120))]),
    jpeg(300, 200, [exif(3)]),
    png(640, 480),
    webp("VP8 ", 1000, 700),
    webp("VP8L", 1000, 700),
    webp("VP8X", 1000, 700),
  ];
  for (let round = 0; round < HEADERS; round++) {
    const kind = round % heads.length;
    const header = readImageHeader(damage(heads[kind] ?? fail("no picture"), round));
    const { offset, length } = header?.exifThumbnail ?? {};
    const line = header && [header.format, header.width, header.height, header.orientation, offset, length];
    expect(line?.join(" ") ?? "none", `picture ${kind}, round ${round}`).toBe(before(round));
  }
});

describe("the renditions plugin", { timeout: 170_000 }, () => {
  afterAll(endProcesses);

  it("refuses or draws every damaged picture and goes on", async () => {
    const h = createPluginHarness(componentPlugin("renditions"), { capabilities: ["renditions"] });
    await h.hello();
    const names = Object.keys(recorded.whole);
    const all = await Promise.all(
      names.map(async (name) => [name, await recordedInput(`pictures/${name}`)] as const),
    );
    let other = 0;
    for (let round = 0; round < ROUNDS; round++) {
      const [name, picture] = all[round % all.length] ?? fail("no picture");
      const before = recorded.damaged[round] ?? fail("not recorded");
      const after = await outcome(h, damage(picture, round));
      // A picture is drawn, or it is refused as one that fdash need not try again.
      if (!drawn(after)) expect(["invalidInput", "unsupported"], `${name}, round ${round}`).toContain(after);
      if (drawn(before) === drawn(after)) expect(after, `${name}, round ${round}`).toBe(before);
      else other++;
    }
    // Other decoders give up at other places, in both directions; most pictures end the same.
    expect(other).toBeLessThan(ROUNDS / 5);
    for (const [name, picture] of all)
      expect(await outcome(h, picture), name).toBe(recorded.whole[name as keyof typeof recorded.whole]);
  });
});
