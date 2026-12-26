// @vitest-environment happy-dom
import type { EntryDto, RootDto, VfsPathDto } from "@fdash-app/contracts";
import type { CoreClient } from "@fdash-app/web-core";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { answerListing, listingItems } from "../test-support/listing.ts";
import { renderWithApp } from "../test-support/render.tsx";
import { FolderPicker, type FolderPickerProps } from "./folder-picker.tsx";

afterEach(cleanup);

const capabilities = (writable: boolean) => ({
  writable,
  caseSensitive: true,
  supportsSymlinks: true,
  supportsPosixPermissions: true,
});
const roots: RootDto[] = [
  { path: { rootId: "work", segments: [] }, label: "work", capabilities: capabilities(true) },
  { path: { rootId: "archive", segments: [] }, label: "archive", capabilities: capabilities(false) },
];
const dir = (rootId: string, segments: string[]): EntryDto => ({
  path: { rootId, segments },
  displayName: segments.at(-1) ?? rootId,
  kind: "directory",
  mtimeMs: 0,
  isHidden: false,
});
/** Folders of the fake core, by path text. */
const folders: Record<string, EntryDto[]> = {
  "/work": [dir("work", ["src"]), dir("work", ["dst"]), { ...dir("work", ["notes.txt"]), kind: "file" }],
  "/work/src": [],
  "/archive": [dir("archive", ["old"])],
};
const client: Partial<CoreClient> = {
  readListing: async ({ path: text }, onItem) => {
    const [, rootId = "", ...segments] = text.split("/");
    return answerListing(listingItems({ rootId, segments }, folders[text] ?? []), undefined, onItem);
  },
};

function open(overrides: Partial<FolderPickerProps> = {}) {
  const chosen: (VfsPathDto | null)[] = [];
  renderWithApp(
    <FolderPicker
      request={{ title: "Copy to folder", canChoose: (path) => path.rootId === "work" }}
      openTabs={[
        { rootId: "work", segments: ["src"] },
        { rootId: "work", segments: ["src"] },
      ]}
      roots={roots}
      groups={[
        {
          id: "places",
          label: "Places",
          folders: [{ path: { rootId: "work", segments: ["dst"] }, name: "Drop zone" }],
        },
      ]}
      onChoose={(path) => void chosen.push(path)}
      onCancel={() => void chosen.push(null)}
      {...overrides}
    />,
    client,
  );
  return { dialog: screen.getByRole("dialog", { name: "Copy to folder" }), chosen };
}

const group = (dialog: HTMLElement, name: string) =>
  within(within(dialog).getByRole("group", { name }))
    .getAllByRole("button")
    .map((button) => button.textContent);

describe("FolderPicker", () => {
  it("starts with open tabs (once each), roots and the groups modules offer", () => {
    const { dialog } = open();
    expect(group(dialog, "Open tabs")).toEqual(["/work/src"]);
    expect(group(dialog, "Roots")).toEqual(["work", "archive"]);
    expect(group(dialog, "Places")).toEqual(["Drop zone"]);
    expect(within(dialog).queryByRole("button", { name: "Choose this folder" })).toBeNull();
  });

  it("browses into subfolders and up, and chooses the folder shown", async () => {
    const { dialog, chosen } = open();
    fireEvent.click(within(dialog).getByRole("button", { name: "work" }));
    expect(await within(dialog).findByRole("button", { name: "src" })).toBeTruthy();
    expect(group(dialog, "Folders")).toEqual(["src", "dst"]);
    fireEvent.click(within(dialog).getByRole("button", { name: "src" }));
    expect(within(dialog).getByRole("status", { name: "Folder" }).textContent).toBe("/work/src");
    fireEvent.click(within(dialog).getByRole("button", { name: "Up one folder" }));
    expect(within(dialog).getByRole("status", { name: "Folder" }).textContent).toBe("/work");
    fireEvent.click(within(dialog).getByRole("button", { name: "Choose this folder" }));
    expect(chosen).toEqual([{ rootId: "work", segments: [] }]);
  });

  it("cannot choose a folder the request refuses (read-only)", async () => {
    const { dialog, chosen } = open();
    fireEvent.click(within(dialog).getByRole("button", { name: "archive" }));
    await within(dialog).findByRole("button", { name: "old" });
    expect(within(dialog).getByRole("button", { name: "Choose this folder" })).toHaveProperty(
      "disabled",
      true,
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(chosen).toEqual([null]);
  });
});
