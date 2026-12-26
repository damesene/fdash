// @vitest-environment happy-dom
import type { PlanDto } from "@fdash-app/contracts";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderWithApp } from "../test-support/render.tsx";
import { PlanPreviewDialog, ReportDialog, UNASKED_PAUSE_MS } from "./plugin-dialogs.tsx";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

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

const shown = { plan, sending: false, refusal: null };
const formats = { size: (bytes: number) => `${bytes} B` };

/** The change of a song that has this many names. */
const song = (name: string, hardLinks: number): PlanDto["operations"][number] => ({
  type: "writeFile",
  path: { rootId: "media", segments: [name] },
  size: 110,
  sha256: "0".repeat(64),
  edit: {
    ...{ oldSize: 100, newBytes: 20, bytesToWrite: 110, hardLinks, keepsTime: hardLinks > 1 },
    takesFrom: hardLinks > 1 ? [{ rootId: "backup", segments: ["cover.jpg"] }] : [],
    changes: [
      { label: "Title", before: "Old", after: "New" },
      { label: "Year", after: "1999" },
    ],
  },
});

/** What a screen reader says of a control after its name. */
const said = (control: HTMLElement) =>
  (control.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .map((id) => control.ownerDocument.getElementById(id)?.textContent)
    .join("");

/** 300 songs of one album in one folder; the one at 212 gets another year. */
const manySongs = Array.from({ length: 300 }, (_, at): PlanDto["operations"][number] => {
  const operation = song(`${at}.mp3`, at === 40 ? 2 : 1);
  if (operation.type !== "writeFile" || operation.edit === undefined) return operation;
  const changes = [
    { label: "Album", after: "Tape Three" },
    { label: "Year", after: at === 212 ? "1919" : "1991" },
    { label: "Track", after: `${at}` },
  ];
  return { ...operation, edit: { ...operation.edit, changes } };
});

describe("plan preview", () => {
  it("lists every operation and runs the plan only on Run", () => {
    const onDecide = vi.fn();
    renderWithApp(<PlanPreviewDialog formats={formats} shown={shown} onDecide={onDecide} />);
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
    renderWithApp(<PlanPreviewDialog formats={formats} shown={shown} onDecide={onDecide} />);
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

  it("shows what an edit changes and costs, and leaves a file with other names unticked", () => {
    const onDecide = vi.fn();
    const operations = [song("a.mp3", 1), song("b.mp3", 2)];
    const edits = { ...shown, plan: { ...plan, operations } };
    renderWithApp(<PlanPreviewDialog formats={formats} shown={edits} onDecide={onDecide} />);
    const dialog = screen.getByRole("dialog", { name: "Plan: Organize" });
    const [plain, linked] = ["a.mp3", "b.mp3"].map((name) =>
      within(dialog).getByRole<HTMLInputElement>("checkbox", { name: `Change /media/${name}` }),
    ) as [HTMLInputElement, HTMLInputElement];
    // What both change is said once above them, what is to know of one stands at it.
    expect(within(dialog).getByRole("heading", { name: "/media" })).toBeDefined();
    expect(said(plain)).toContain("Title: Old → New · Year: (none) → 1999, in 2 files");
    expect(said(linked)).toBe("Hard linksBytes of another fileTime kept");
    const details = (name: string, at: number) => {
      const text = () => within(dialog).getAllByRole("listitem")[at]?.textContent ?? "";
      const item = within(dialog).getByRole("button", { name: `Details of ${name}` });
      expect(item.getAttribute("aria-expanded")).toBe("false");
      const before = text();
      fireEvent.click(item);
      expect(item.getAttribute("aria-expanded")).toBe("true");
      return text().slice(before.length);
    };
    expect(details("a.mp3", 0)).toBe(
      "The plugin says it changes:Title: Old → NewYear: (none) → 1999" +
        "Size: 100 B → 110 B. 110 B to write, 20 B of it from the plugin.",
    );
    const linkedDetails = details("b.mp3", 1);
    expect(linkedDetails).toContain("Also takes bytes from /backup/cover.jpg");
    expect(linkedDetails).toContain("This file has 2 names (hard links).");
    expect(linkedDetails).toContain("The modification time stays");
    expect([plain.checked, linked.checked]).toEqual([true, false]);
    expect(dialog.textContent).toContain("110 B go to the disk");
    fireEvent.click(within(dialog).getByRole("button", { name: "Run" }));
    fireEvent.click(linked);
    expect(dialog.textContent).toContain("220 B go to the disk");
    fireEvent.click(within(dialog).getByRole("button", { name: "Run" }));
    expect(onDecide.mock.calls).toEqual([
      [true, [1]],
      [true, []],
    ]);
  });

  it("says once what hundreds of files share, and leads to the one that is unlike them", () => {
    const onDecide = vi.fn();
    const many = { ...shown, plan: { ...plan, operations: manySongs } };
    renderWithApp(<PlanPreviewDialog formats={formats} shown={many} onDecide={onDecide} />);
    const dialog = screen.getByRole("dialog", { name: "Plan: Organize" });
    const items = () => within(dialog).getAllByRole("listitem");
    expect(items()[0]?.textContent).toBe(
      "/media300 files" +
        "Album: (none) → Tape Three, in 300 filesYear: (none) → 1991, in 299 of 300 files" +
        "0.mp3Track: 0",
    );
    expect(items()[1]?.textContent).toBe("1.mp3Track: 1");
    const chips = within(dialog).getByRole("group", { name: "Show" });
    expect(
      within(chips)
        .getAllByRole("button")
        .map((chip) => [chip.textContent, chip.getAttribute("aria-pressed")]),
    ).toEqual([
      ["All: 300", "true"],
      ["Hard links: 1", "false"],
      ["Unlike the others: 1", "false"],
      ["Bytes of another file: 1", "false"],
      ["Time kept: 1", "false"],
    ]);
    fireEvent.click(within(chips).getByRole("button", { name: "Unlike the others: 1" }));
    expect(items().map((item) => item.getAttribute("aria-setsize"))).toEqual(["1"]);
    const wrong = within(dialog).getByRole("checkbox", { name: "Change /media/212.mp3" });
    expect(said(wrong)).toContain("Unlike the others: Year: 1919 · Track: 212");
    fireEvent.click(wrong);
    // The hard linked one was never ticked.
    expect(within(dialog).getByRole("status").textContent).toBe("298 of 300 will run.");
    fireEvent.click(within(chips).getByRole("button", { name: "All: 300" }));
    expect(within(dialog).getByRole("list", { name: "300 operations" })).toBeDefined();
    fireEvent.click(within(dialog).getByRole("button", { name: "Run" }));
    expect(onDecide.mock.calls).toEqual([[true, [40, 212]]]);
  });

  it("lets a long plan of other operations be looked at by their kinds", () => {
    const operations = [
      ...plan.operations,
      ...Array.from({ length: 10 }, (_, at) => ({
        type: "delete" as const,
        path: { rootId: "media", segments: [`${at}.nfo`] },
      })),
    ];
    renderWithApp(
      <PlanPreviewDialog
        formats={formats}
        shown={{ ...shown, plan: { ...plan, operations } }}
        onDecide={() => undefined}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Move: 1" }));
    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "Move /media/a.mkv to /media/Movies/a.mkv",
    ]);
  });

  it("waits for the core without losing the focus, and says why it refused with the ticks as they were", () => {
    const onDecide = vi.fn();
    const { rerender } = renderWithApp(
      <PlanPreviewDialog formats={formats} shown={shown} onDecide={onDecide} />,
    );
    const mkdir = screen.getByRole<HTMLInputElement>("checkbox", { name: "Create folder /media/Movies" });
    fireEvent.click(mkdir);
    // Enter on a checkbox runs the plan.
    mkdir.focus();
    fireEvent.keyDown(mkdir, { key: "Enter" });
    expect(onDecide.mock.calls).toEqual([[true, [0]]]);
    rerender(<PlanPreviewDialog formats={formats} shown={{ ...shown, sending: true }} onDecide={onDecide} />);
    const run = screen.getByRole("button", { name: "Run" });
    expect(run.getAttribute("aria-disabled")).toBe("true");
    expect(run.ownerDocument.activeElement).toBe(run);
    expect(mkdir.disabled).toBe(true);
    rerender(
      <PlanPreviewDialog formats={formats} shown={{ ...shown, refusal: "Gone" }} onDecide={onDecide} />,
    );
    expect(screen.getByRole("alert").textContent).toBe("Gone");
    expect([mkdir.checked, mkdir.disabled]).toEqual([false, false]);
    fireEvent.click(mkdir);
    fireEvent.click(run);
    expect(onDecide).toHaveBeenLastCalledWith(true, []);
  });

  it("that opened by itself has the focus on no control, and runs only by a press after a quiet moment", () => {
    vi.useFakeTimers();
    const onDecide = vi.fn();
    renderWithApp(
      <PlanPreviewDialog formats={formats} shown={{ ...shown, unasked: true }} onDecide={onDecide} />,
    );
    const dialog = screen.getByRole("dialog", { name: "Plan: Organize" });
    const run = within(dialog).getByRole("button", { name: "Run" });
    const waits = () => run.getAttribute("aria-disabled") === "true";
    const pass = (time: number) =>
      act(() => {
        vi.advanceTimersByTime(time);
      });
    expect(dialog.ownerDocument.activeElement).toBe(dialog);
    pass(UNASKED_PAUSE_MS - 1);
    expect(waits()).toBe(true);
    // Quick clicks at one spot: each starts the pause again.
    for (let click = 0; click < 5; click += 1) {
      fireEvent.click(run);
      pass(UNASKED_PAUSE_MS - 1);
    }
    expect([waits(), onDecide.mock.calls.length]).toEqual([true, 0]);
    expect(run.ownerDocument.activeElement).toBe(dialog);
    pass(1);
    expect(waits()).toBe(false);
    fireEvent.keyDown(dialog, { key: "Enter" });
    expect(onDecide).not.toHaveBeenCalled();
    fireEvent.click(run);
    expect(onDecide.mock.calls).toEqual([[true, []]]);
  });

  it("draws only the operations near the ones in view and counts them all", () => {
    const operations = Array.from({ length: 20_000 }, (_, at) => ({
      type: "delete" as const,
      path: { rootId: "media", segments: [`${at}.mkv`] },
    }));
    renderWithApp(
      <PlanPreviewDialog
        formats={formats}
        shown={{ ...shown, plan: { ...plan, operations } }}
        onDecide={() => undefined}
      />,
    );
    const items = within(screen.getByRole("list", { name: "20000 operations" })).getAllByRole("listitem");
    expect(items.length).toBeLessThan(200);
    expect(items[1]?.getAttribute("aria-posinset")).toBe("2");
    expect(items[1]?.getAttribute("aria-setsize")).toBe("20000");
  });

  it("says what a plugin operation reads and writes", () => {
    renderWithApp(
      <PlanPreviewDialog
        formats={formats}
        shown={{
          ...shown,
          plan: {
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
          },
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
