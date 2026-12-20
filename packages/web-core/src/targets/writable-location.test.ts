import type { RootDto, VfsPathDto } from "@fdash/contracts";
import { describe, expect, it } from "vitest";
import { isWritableLocation } from "./writable-location.ts";

const capabilities = (writable: boolean) => ({
  writable,
  caseSensitive: true,
  supportsSymlinks: true,
  supportsPosixPermissions: true,
});
const roots: readonly RootDto[] = [
  { path: { rootId: "work", segments: [] }, label: "work", capabilities: capabilities(true) },
  { path: { rootId: "archive", segments: [] }, label: "archive", capabilities: capabilities(false) },
];

describe("isWritableLocation", () => {
  it("allows folders of a writable root", () => {
    expect(isWritableLocation(roots, { rootId: "work", segments: ["src"] })).toBe(true);
    expect(isWritableLocation(roots, { rootId: "work", segments: [] })).toBe(true);
  });

  it("refuses read-only and unknown roots", () => {
    expect(isWritableLocation(roots, { rootId: "archive", segments: ["x"] })).toBe(false);
    expect(isWritableLocation(roots, { rootId: "gone", segments: [] })).toBe(false);
    expect(isWritableLocation([], { rootId: "work", segments: [] })).toBe(false);
  });

  it("refuses a folder inside a mounted archive, even of a writable root", () => {
    const inArchive: VfsPathDto = {
      rootId: "work",
      mount: { source: { rootId: "work", segments: ["a.zip"] }, providerId: "zip" },
      segments: ["inner"],
    };
    expect(isWritableLocation(roots, inArchive)).toBe(false);
  });
});
