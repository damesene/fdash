import type { RootDto, VfsPathDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { workspaceReducer } from "../workspace/workspace.ts";
import { createWorkspace } from "../workspace/workspace-state.ts";
import { isWritableLocation, writableActiveFolder } from "./writable-location.ts";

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

describe("writableActiveFolder", () => {
  const at = (location: VfsPathDto | null) =>
    writableActiveFolder({
      workspace: workspaceReducer(createWorkspace({ panels: ["l", "r"], tabs: ["l1", "r1"] }), {
        type: "navigate",
        location,
      }),
      isWritable: (path) => isWritableLocation(roots, path),
    });

  it("is the active folder where files can be written, else null", () => {
    expect(at({ rootId: "work", segments: ["src"] })).toEqual({ rootId: "work", segments: ["src"] });
    expect(at({ rootId: "archive", segments: ["x"] })).toBeNull();
    expect(at(null)).toBeNull();
  });
});
