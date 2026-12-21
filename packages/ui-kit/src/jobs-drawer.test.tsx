// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { type JobRowItem, JobsDrawer } from "./jobs-drawer.tsx";

afterEach(cleanup);

const running: JobRowItem = {
  id: "j1",
  label: "Copy 2 items",
  name: "Copy 2 items",
  tone: "plain",
  progress: { label: "Progress of Copy 2 items", fraction: 0.25 },
  end: { commandId: "job.cancel", name: "Cancel Copy 2 items" },
  detail: "Running, 25 % · a.mkv",
  actions: [],
};

const failed: JobRowItem = {
  id: "j2",
  label: "Delete 1 item",
  name: "Delete 1 item",
  tone: "failed",
  lead: { commandId: "job.retry", name: "Retry Delete 1 item", icon: "retry" },
  end: { commandId: "job.remove", name: "Remove Delete 1 item" },
  detail: "Failed: disk full",
  actions: [],
};

const report: JobRowItem = {
  id: "j3",
  label: "Checksums",
  name: "Checksums",
  tone: "plain",
  marker: "done",
  progress: { label: "Progress of Checksums", fraction: 1 },
  end: { commandId: "job.remove", name: "Remove Checksums" },
  detail: "Done",
  actions: [{ id: "job.showReport", label: "Report", name: "Report Checksums" }],
};

describe("JobsDrawer", () => {
  it("draws each job as a row like its chip, grouped, and runs the commands of its glyphs and buttons", () => {
    const calls: string[] = [];
    render(
      <JobsDrawer
        id="drawer"
        title="Jobs"
        emptyText="No jobs"
        sections={[
          { title: "Pending", items: [running, failed] },
          { title: "Finished", items: [report] },
        ]}
        onAction={(jobId, commandId) => calls.push(`${commandId} ${jobId}`)}
        focusId="j2"
      />,
    );
    const drawer = screen.getByRole("region", { name: "Jobs" });
    expect(drawer.id).toBe("drawer");
    const pending = within(drawer).getByRole("list", { name: "Pending" });
    expect(
      within(pending)
        .getAllByRole("listitem")
        .map((row) => row.getAttribute("aria-label")),
    ).toEqual(["Copy 2 items", "Delete 1 item"]);
    const row = within(pending).getByRole("listitem", { name: "Copy 2 items" });
    expect(
      within(row)
        .getByRole("progressbar", { name: "Progress of Copy 2 items" })
        .getAttribute("aria-valuenow"),
    ).toBe("25");
    expect(row.textContent).toContain("Running, 25 % · a.mkv");
    // A row's label is text, not a details button: only its glyphs are buttons.
    expect(
      within(row)
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label")),
    ).toEqual(["Cancel Copy 2 items"]);
    const failedRow = within(pending).getByRole("listitem", { name: "Delete 1 item" });
    expect(failedRow.getAttribute("aria-current")).toBe("true");
    fireEvent.click(within(failedRow).getByRole("button", { name: "Retry Delete 1 item" }));
    fireEvent.click(within(failedRow).getByRole("button", { name: "Remove Delete 1 item" }));
    const finished = within(drawer).getByRole("list", { name: "Finished" });
    fireEvent.click(within(finished).getByRole("button", { name: "Report Checksums" }));
    expect(calls).toEqual(["job.retry j2", "job.remove j2", "job.showReport j3"]);
  });

  it("says so when there are no jobs, and keeps its controls without a heading", () => {
    render(
      <JobsDrawer
        title="Jobs"
        emptyText="No jobs"
        sections={[
          { title: "Pending", items: [] },
          { title: "Finished", items: [] },
        ]}
        onAction={() => undefined}
        showHeading={false}
        headerAction={<span>Controls</span>}
      />,
    );
    const drawer = screen.getByRole("region", { name: "Jobs" });
    expect(drawer.textContent).toContain("No jobs");
    expect(drawer.textContent).toContain("Controls");
    expect(within(drawer).queryByRole("heading")).toBeNull();
    expect(within(drawer).queryByRole("listitem")).toBeNull();
  });

  it("puts the heading and its controls first, before the rows (they stay put while the rows scroll, e2e)", () => {
    render(
      <JobsDrawer
        title="Jobs"
        emptyText="No jobs"
        sections={[{ title: "Finished", items: [report] }]}
        onAction={() => undefined}
        headerAction={<button type="button">Clear finished</button>}
      />,
    );
    const drawer = screen.getByRole("region", { name: "Jobs" });
    const heading = within(drawer).getByRole("heading", { name: "Jobs" });
    const clear = within(drawer).getByRole("button", { name: "Clear finished" });
    const list = within(drawer).getByRole("list", { name: "Finished" });
    const follows = (a: Node, b: Node) =>
      (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    expect(follows(heading, clear)).toBe(true);
    expect(follows(clear, list)).toBe(true);
    expect(list.contains(clear)).toBe(false);
  });
});
