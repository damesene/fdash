// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { JobTileItem } from "./job-tile.tsx";
import { JobsBar } from "./jobs-bar.tsx";
import { JobsDrawer } from "./jobs-drawer.tsx";

afterEach(cleanup);

const draft: JobTileItem = {
  id: "d",
  label: "Copy · 3 items",
  name: "Copy · 3 items",
  tone: "waiting",
  lead: { commandId: "job.start", name: "Start Copy · 3 items here", icon: "start" },
  end: { commandId: "clipboard.clear", name: "Discard Copy · 3 items" },
  details: { commandId: "job.showDetails", name: "Copy · 3 items: Not started" },
};
const running: JobTileItem = {
  id: "r",
  label: "Copy · a.txt",
  name: 'Copy "a.txt" to /work/dst',
  tone: "plain",
  end: { commandId: "job.cancel", name: 'Cancel Copy "a.txt" to /work/dst' },
  details: { commandId: "job.showDetails", name: 'Copy "a.txt" to /work/dst: Running, 40 %' },
  progress: { label: 'Progress of Copy "a.txt" to /work/dst', fraction: 0.4 },
};
const queued: JobTileItem = {
  id: "q",
  label: "Move b.txt",
  name: "Move b.txt",
  tone: "plain",
  marker: "queued",
  end: { commandId: "job.cancel", name: "Cancel Move b.txt" },
  details: { commandId: "job.showDetails", name: "Move b.txt: Queued" },
};
const failed: JobTileItem = {
  id: "f",
  label: "Pack c",
  name: "Pack c",
  tone: "failed",
  lead: { commandId: "job.retry", name: "Retry Pack c", icon: "retry" },
  end: { commandId: "job.remove", name: "Remove Pack c" },
  details: { commandId: "job.showDetails", name: "Pack c: Failed" },
};

function renderBar(items: readonly JobTileItem[], calls: string[] = []) {
  render(
    <JobsBar
      label="Pending jobs"
      items={items}
      onAction={(jobId, commandId) => calls.push(`${commandId} ${jobId}`)}
    />,
  );
  return calls;
}

describe("JobsBar", () => {
  it("draws a chip per job in the given order, each with its buttons named after the job", () => {
    const calls = renderBar([draft, running, queued, failed]);
    const bar = screen.getByRole("region", { name: "Pending jobs" });
    expect(
      within(bar)
        .getAllByRole("listitem")
        .map((chip) => chip.getAttribute("aria-label")),
    ).toEqual(["Copy · 3 items", 'Copy "a.txt" to /work/dst', "Move b.txt", "Pack c"]);
    fireEvent.click(screen.getByRole("button", { name: "Start Copy · 3 items here" }));
    fireEvent.click(screen.getByRole("button", { name: "Discard Copy · 3 items" }));
    fireEvent.click(screen.getByRole("button", { name: "Copy · 3 items: Not started" }));
    fireEvent.click(screen.getByRole("button", { name: 'Cancel Copy "a.txt" to /work/dst' }));
    fireEvent.click(screen.getByRole("button", { name: "Retry Pack c" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove Pack c" }));
    expect(calls).toEqual([
      "job.start d",
      "clipboard.clear d",
      "job.showDetails d",
      "job.cancel r",
      "job.retry f",
      "job.remove f",
    ]);
  });

  it("shows a chip's short label and names it, also in its tooltip, by the long one", () => {
    renderBar([running]);
    const chip = screen.getByRole("listitem", { name: 'Copy "a.txt" to /work/dst' });
    expect(chip.textContent).toBe("Copy · a.txt");
    const details = within(chip).getByRole("button", { name: 'Copy "a.txt" to /work/dst: Running, 40 %' });
    expect(details.getAttribute("title")).toBe('Copy "a.txt" to /work/dst');
  });

  it("shows a running job's progress as a progress bar and a queued job's hourglass as no button", () => {
    renderBar([running, queued]);
    const progress = screen.getByRole("progressbar", { name: 'Progress of Copy "a.txt" to /work/dst' });
    expect(progress.getAttribute("aria-valuenow")).toBe("40");
    const chip = screen.getByRole("listitem", { name: "Move b.txt" });
    expect(
      within(chip)
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label")),
    ).toEqual(["Move b.txt: Queued", "Cancel Move b.txt"]);
  });

  it("shows a job that just finished full and checked, with only its X", () => {
    const done: JobTileItem = {
      id: "s",
      label: "Copy c.txt",
      name: "Copy c.txt",
      tone: "plain",
      marker: "done",
      progress: { label: "Progress of Copy c.txt", fraction: 1 },
      end: { commandId: "job.remove", name: "Remove Copy c.txt" },
      details: { commandId: "job.showDetails", name: "Copy c.txt: Done" },
    };
    renderBar([done]);
    const chip = screen.getByRole("listitem", { name: "Copy c.txt" });
    expect(within(chip).getByRole("progressbar").getAttribute("aria-valuenow")).toBe("100");
    expect(
      within(chip)
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label")),
    ).toEqual(["Copy c.txt: Done", "Remove Copy c.txt"]);
  });

  it("does nothing on a disabled Start, which never falls through to the details", () => {
    const lead = { commandId: "job.start", name: "Start Copy · 3 items here", icon: "start" as const };
    const calls = renderBar([{ ...draft, lead: { ...lead, disabled: true } }]);
    const start = screen.getByRole("button", { name: "Start Copy · 3 items here" });
    expect(start.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(start);
    expect(calls).toEqual([]);
  });
});

describe("JobsBar room", () => {
  it("draws as many chips as fit at their narrowest, the newest first", () => {
    const width = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 250 });
    const style = vi.spyOn(globalThis, "getComputedStyle").mockReturnValue({
      getPropertyValue: (name: string) => (name === "--fd-job-chip-min" ? "100px" : ""),
      columnGap: "0px",
    } as unknown as CSSStyleDeclaration);
    try {
      renderBar([draft, running, queued, failed]);
      expect(screen.getAllByRole("listitem").map((chip) => chip.getAttribute("aria-label"))).toEqual([
        "Copy · 3 items",
        'Copy "a.txt" to /work/dst',
      ]);
    } finally {
      style.mockRestore();
      if (width !== undefined) Object.defineProperty(HTMLElement.prototype, "clientWidth", width);
    }
  });
});

describe("JobsDrawer focus", () => {
  it("marks the job a chip's details asked for as current", () => {
    render(
      <JobsDrawer
        title="Jobs"
        emptyText="No jobs."
        sections={[
          {
            title: "Pending",
            items: [
              { id: "a", label: "A", name: "A", tone: "plain", detail: "Running", actions: [] },
              { id: "b", label: "B", name: "B", tone: "failed", detail: "Failed", actions: [] },
            ],
          },
        ]}
        onAction={() => undefined}
        focusId="b"
      />,
    );
    expect(screen.getByRole("listitem", { name: "B" }).getAttribute("aria-current")).toBe("true");
    expect(screen.getByRole("listitem", { name: "A" }).getAttribute("aria-current")).toBeNull();
  });
});
