// @vitest-environment happy-dom
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ViewerQuestion } from "../features/viewers/use-viewers.ts";
import { renderWithApp } from "../test-support/render.tsx";
import { OpenWithDialog } from "./open-with-dialog.tsx";

afterEach(cleanup);

const PATH = { rootId: "media", segments: ["notes.txt"] };
const TEXT = {
  id: "text-viewer.text",
  title: "Text",
  pluginId: "text-viewer",
  pluginVersion: "1.0.0",
  page: "dist/ui/index.html",
  readsFiles: true,
  renditions: false,
  settings: false,
  takesFiles: false,
  tasks: false,
};
const HEX = { ...TEXT, id: "hex.view", title: "Hex", pluginId: "hex" };

function ask(question: Omit<ViewerQuestion, "path" | "opener">) {
  const [choose, download] = [vi.fn(), vi.fn()];
  renderWithApp(
    <OpenWithDialog
      question={{ ...question, path: PATH, opener: "a" }}
      onChoose={choose}
      onDownload={download}
      onClose={() => undefined}
    />,
  );
  return { choose, download };
}

describe("OpenWithDialog", () => {
  it("asks which viewer opens the file and passes on Always use", () => {
    const { choose } = ask({
      name: "notes.txt",
      matches: { viewers: [TEXT, HEX], extension: ".txt", chosen: false },
    });
    const dialog = screen.getByRole("dialog", { name: "Open notes.txt with" });
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Always use for .txt" }));
    expect(
      within(dialog)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["Text", "Hex", "Download"]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Hex" }));
    expect(choose).toHaveBeenCalledWith(HEX, true);
  });

  it("offers Download alone for a file no viewer opens, without Always use", () => {
    const { choose, download } = ask({
      name: "film.mkv",
      matches: { viewers: [], extension: ".mkv", chosen: false },
    });
    const dialog = screen.getByRole("dialog", { name: "Open film.mkv with" });
    expect(dialog.textContent).toContain("No viewer opens this file.");
    expect(within(dialog).queryByRole("checkbox")).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Download" }));
    expect(download).toHaveBeenCalled();
    expect(choose).not.toHaveBeenCalled();
  });

  it("says a file without an extension cannot be remembered", () => {
    ask({ name: "README", matches: { viewers: [TEXT], extension: "", chosen: false } });
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.getByRole("dialog").textContent).toContain("cannot be remembered");
  });
});
