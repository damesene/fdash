// @vitest-environment happy-dom
import type { PlanDto } from "@fdash-app/contracts";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderWithApp } from "../test-support/render.tsx";
import { PlanPreviewDialog, ReportDialog } from "./plugin-dialogs.tsx";

afterEach(cleanup);

const plan: PlanDto = {
  id: "plan-1",
  title: "Organize",
  origin: { kind: "plugin", pluginId: "organizer" },
  operations: [
    { type: "mkdir", path: { rootId: "media", segments: ["Movies"] } },
    {
      type: "move",
      from: { rootId: "media", segments: ["a.mkv"] },
      to: { rootId: "media", segments: ["Movies", "a.mkv"] },
    },
  ],
  conflictPolicy: "skip",
  requiresConfirmation: true,
};

describe("plan preview", () => {
  it("lists every operation and runs the plan only on Run", () => {
    const onDecide = vi.fn();
    renderWithApp(<PlanPreviewDialog plan={plan} onDecide={onDecide} />);
    const dialog = screen.getByRole("dialog", { name: "Plan: Organize" });
    const operations = within(dialog).getByRole("list", { name: "2 operations" });
    expect(
      within(operations)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["Create folder /media/Movies", "Move /media/a.mkv to /media/Movies/a.mkv"]);
    expect(dialog.textContent).toContain("Proposed by the plugin organizer.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Run" }));
    expect(onDecide.mock.calls).toEqual([
      [false, []],
      [true, []],
    ]);
  });

  it("runs without the operations the user unticked, and not at all with none ticked", () => {
    const onDecide = vi.fn();
    renderWithApp(<PlanPreviewDialog plan={plan} onDecide={onDecide} />);
    const dialog = screen.getByRole("dialog", { name: "Plan: Organize" });
    const move = within(dialog).getByRole("checkbox", { name: "Move /media/a.mkv to /media/Movies/a.mkv" });
    const mkdir = within(dialog).getByRole("checkbox", { name: "Create folder /media/Movies" });
    expect([mkdir, move].map((box) => (box as HTMLInputElement).checked)).toEqual([true, true]);
    fireEvent.click(move);
    expect(within(dialog).getByRole("status").textContent).toBe("1 of 2 will run.");
    fireEvent.click(mkdir);
    expect(within(dialog).getByRole("button", { name: "Run" })).toHaveProperty("disabled", true);
    fireEvent.click(mkdir);
    fireEvent.click(within(dialog).getByRole("button", { name: "Run" }));
    expect(onDecide.mock.calls).toEqual([[true, [1]]]);
  });

  it("says what a plugin operation reads and writes", () => {
    renderWithApp(
      <PlanPreviewDialog
        plan={{
          ...plan,
          operations: [
            {
              type: "pluginOperation",
              pluginId: "archive-zip",
              operationId: "pack",
              input: null,
              inputs: [
                { rootId: "media", segments: ["a.txt"] },
                { rootId: "media", segments: ["b.txt"] },
              ],
              declaredOutputs: [{ rootId: "media", segments: ["a.zip"] }],
            },
          ],
        }}
        onDecide={() => undefined}
      />,
    );
    expect(
      screen.getByRole("checkbox", {
        name: "pack by archive-zip: /media/a.txt, /media/b.txt → /media/a.zip",
      }),
    ).toBeDefined();
  });
});

describe("report", () => {
  it("shows the rows in a table and copies them as tab-separated text", async () => {
    const copyText = vi.fn(async () => true);
    const onNotice = vi.fn();
    const report = {
      title: "SHA-256 checksums",
      columns: [
        { id: "name", title: "Name", kind: "text" as const },
        { id: "size", title: "Size", kind: "number" as const },
      ],
      rows: [
        { name: "a.txt", size: 5 },
        { name: "b.txt", size: 3 },
      ],
    };
    renderWithApp(
      <ReportDialog
        shown={{ label: "Hash", report }}
        copyText={copyText}
        onNotice={onNotice}
        onClose={() => undefined}
      />,
    );
    const table = screen.getByRole("table", { name: "Report: SHA-256 checksums" });
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((cell) => cell.textContent),
    ).toEqual(["Name", "Size"]);
    expect(
      within(table)
        .getAllByRole("row")
        .map((row) => row.textContent),
    ).toEqual(["NameSize", "a.txt5", "b.txt3"]);
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    expect(copyText).toHaveBeenCalledWith("Name\tSize\na.txt\t5\nb.txt\t3\n");
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith("Report copied", "info"));
  });
});
