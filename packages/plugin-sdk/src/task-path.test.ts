import { expect, it } from "vitest";
import { taskPath } from "./task-path.ts";

it("gives a task the path of a page's file, with names that are no text and archives in archives", () => {
  const zip = { rootId: "media", segments: ["a.zip"] };
  const inner = {
    rootId: "media",
    mount: { source: zip, providerId: "zip.zip" },
    segments: [{ bytes: "Yf8=" }],
  };
  const path = { rootId: "media", mount: { source: inner, providerId: "zip.zip" }, segments: ["b", "c.txt"] };
  // The same path as `paths_with_mounts_and_names_that_are_not_utf8_are_mapped_both_ways` of the core has it.
  expect(taskPath(path)).toEqual({
    rootId: "media",
    mounts: [
      { source: [{ tag: "text", val: "a.zip" }], providerId: "zip.zip" },
      { source: [{ tag: "bytes", val: "Yf8=" }], providerId: "zip.zip" },
    ],
    segments: [
      { tag: "text", val: "b" },
      { tag: "text", val: "c.txt" },
    ],
  });
  expect(taskPath({ rootId: "media", segments: [] })).toEqual({ rootId: "media", mounts: [], segments: [] });
});
