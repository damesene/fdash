import { readdirSync } from "node:fs";
import { expect, it, vi } from "vitest";
import * as rust from "./renditions-parts.ts";

/** The tests of `plugins/renditions` as they are, against the parts of the plugin in Rust. */
const PLUGIN = "../../../plugins/renditions/src";

vi.doMock(`${PLUGIN}/base64.ts`, () => rust.base64);
vi.doMock(`${PLUGIN}/image-header.ts`, () => rust.imageHeader);
vi.doMock(`${PLUGIN}/pixels.ts`, () => rust.pixels);
vi.doMock(`${PLUGIN}/render-image.ts`, () => rust.renderImage);

const SHARED = ["image-header.test.ts", "pixels.test.ts", "render-image.test.ts"];
for (const name of SHARED) await import(`${PLUGIN}/${name}`);

it("runs every test file, against the component", async () => {
  const files = readdirSync(new URL(`${PLUGIN}/`, import.meta.url));
  expect(files.filter((name) => name.endsWith(".test.ts"))).toEqual(SHARED);
  const { renderImage } = (await import(`${PLUGIN}/render-image.ts`)) as typeof rust.renderImage;
  expect(renderImage).toBe(rust.renderImage.renderImage);
});
