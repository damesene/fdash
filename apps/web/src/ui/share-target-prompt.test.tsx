// @vitest-environment happy-dom
import type { VfsPathDto } from "@fdash/contracts";
import type { SharedFilesSource, UploadFile } from "@fdash/web-core";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderWithApp } from "../test-support/render.tsx";
import { ShareTargetPrompt } from "./share-target-prompt.tsx";

afterEach(cleanup);

const FOLDER: VfsPathDto = { rootId: "work", segments: ["inbox"] };
const FILES: readonly UploadFile[] = [{ name: "photo.jpg", size: 3 }];

function shared(): SharedFilesSource & { readonly discarded: string[] } {
  const discarded: string[] = [];
  return {
    discarded,
    pendingShare: () => "s1",
    take: async () => FILES,
    discard: async (id) => {
      discarded.push(id);
    },
  };
}

describe("ShareTargetPrompt (temporary folder choice until the folder picker)", () => {
  it("uploads shared files into the active tab's folder after confirmation", async () => {
    const source = shared();
    const upload = vi.fn(async () => true);
    renderWithApp(
      <ShareTargetPrompt source={source} upload={upload} folder={FOLDER} isWritable={() => true} />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Upload here…" }));
    expect(screen.getByRole("dialog", { name: "Upload shared files" })).toBeTruthy();
    expect(screen.getByRole("list", { name: "Shared files" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Upload" }));
    await waitFor(() => expect(source.discarded).toEqual(["s1"]));
    expect(upload).toHaveBeenCalledWith(FOLDER, FILES);
    expect(screen.queryByRole("button", { name: "Upload here…" })).toBeNull();
  });

  it("cannot upload until a writable folder is open, and can discard the files", async () => {
    const source = shared();
    const upload = vi.fn(async () => true);
    renderWithApp(
      <ShareTargetPrompt source={source} upload={upload} folder={null} isWritable={() => true} />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Upload here…" }));
    expect(screen.getByRole("button", { name: "Upload" })).toHaveProperty("disabled", true);
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    await waitFor(() => expect(source.discarded).toEqual(["s1"]));
    expect(upload).not.toHaveBeenCalled();
  });

  it("keeps the files waiting when the user chooses later", async () => {
    const source = shared();
    renderWithApp(
      <ShareTargetPrompt
        source={source}
        upload={async () => true}
        folder={FOLDER}
        isWritable={() => false}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Upload here…" }));
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: "Upload here…" })).toBeTruthy();
    expect(source.discarded).toEqual([]);
  });
});
