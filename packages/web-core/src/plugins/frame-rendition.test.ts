import { describe, expect, it } from "vitest";
import { frameRendition } from "./frame-rendition.ts";

const url = (token: string) => `https://fdash/api/v1/fs/rendition?token=${token}`;
const placeholder = { format: "thumbhash", value: "1QcSHQRnh493V4dIh4eXh1h4kJUI" };

describe("frameRendition", () => {
  it("gives a ready or available rendition's URL and size, with what the core knows of the file", () => {
    expect(
      frameRendition(
        {
          rendition: {
            state: "available",
            token: "t",
            edge: 2048,
            placeholder,
            pixelSize: { width: 4000, height: 3000 },
          },
        },
        url,
      ),
    ).toEqual({
      url: url("t"),
      edge: 2048,
      placeholder,
      pixelSize: { width: 4000, height: 3000 },
    });
    expect(frameRendition({ rendition: { state: "ready", token: "u", edge: 1024 } }, url)).toEqual({
      url: url("u"),
      edge: 1024,
    });
  });

  it("gives no URL for a failed rendition, no rendition plugin or an unreadable file", () => {
    expect(frameRendition({ rendition: { state: "failed", edge: 2048 } }, url)).toEqual({});
    expect(frameRendition({ rendition: { state: "none" } }, url)).toEqual({});
    expect(frameRendition({ error: "NOT_FOUND" }, url)).toEqual({});
    expect(frameRendition(undefined, url)).toEqual({});
  });
});
