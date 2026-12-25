import { createHash } from "node:crypto";
import { createPluginHarness, type PluginHarness } from "@fdash-app/plugin-sdk/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fail } from "./bounded-streams.ts";
import { componentPlugin } from "./component-plugin.ts";
import { damage } from "./damage.ts";
import recorded from "./recorded/renditions-damaged.json" with { type: "json" };
import { readImageHeader } from "./renditions/parts.ts";
import { exif, jpeg, png, webp } from "./renditions/test-images.ts";
import { type Pictures, pictures } from "./renditions-pictures.ts";
import { endProcesses } from "./server-process.ts";

/**
 * Damaged and hostile pictures: the plugin reads from a header what its first form in JavaScript did, recorded before
 * that one was removed, and no picture ends its process.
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

it("reads the same from damaged headers", () => {
  const heads = [
    jpeg(4000, 3000, [exif(6, jpeg(160, 120))]),
    jpeg(300, 200, [exif(3)]),
    png(640, 480),
    webp("VP8 ", 1000, 700),
    webp("VP8L", 1000, 700),
    webp("VP8X", 1000, 700),
  ];
  const hashes = heads.map(() => createHash("sha256"));
  const found = heads.map(() => 0);
  for (let round = 0; round < HEADERS; round++) {
    const kind = round % heads.length;
    const header = readImageHeader(damage(heads[kind] ?? fail("no picture"), round));
    if (header !== undefined) found[kind] = (found[kind] ?? 0) + 1;
    const { offset, length } = header?.exifThumbnail ?? {};
    const line = header && [header.format, header.width, header.height, header.orientation, offset, length];
    hashes[kind]?.update(`${line?.join(" ") ?? "none"}\n`);
  }
  expect(hashes.map((hash, kind) => [found[kind], hash.digest("hex")])).toEqual(recorded.headers);
});

describe("the renditions plugin", { timeout: 170_000 }, () => {
  let made: Pictures;
  beforeAll(async () => {
    made = await pictures();
  });
  afterAll(endProcesses);

  it("refuses or draws every damaged picture and goes on", async () => {
    const h = createPluginHarness(componentPlugin("renditions"), { capabilities: ["renditions"] });
    await h.hello();
    const all = Object.entries(made);
    const sum = (picture: Uint8Array) => createHash("sha256").update(picture).digest("hex");
    // What was recorded is of these pictures; another version of libvips may write others.
    expect(Object.fromEntries(all.map(([name, picture]) => [name, sum(picture)]))).toEqual(recorded.sums);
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
