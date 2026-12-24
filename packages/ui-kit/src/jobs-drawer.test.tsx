// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { type JobRowItem, JobsDrawer } from "./jobs-drawer.tsx";

afterEach(cleanup);

const running: JobRowItem = {
  id: "j1",
  text: "Copy 2 items",
  label: "Copy 2 items",
  tone: "plain",
  progress: { label: "Progress of Copy 2 items", fraction: 0.25 },
  end: { id: "job.cancel", label: "Cancel Copy 2 items" },
  detail: "Running, 25 % · a.mkv",
  actions: [],
};

const failed: JobRowItem = {
  id: "j2",
  text: "Delete 1 item",
  label: "Delete 1 item",
  tone: "failed",
  lead: { id: "job.lead", label: "Retry Delete 1 item", icon: "retry", tone: "danger" },
  end: { id: "job.remove", label: "Remove Delete 1 item" },
  detail: "Failed: disk full",
  actions: [],
};

const report: JobRowItem = {
  id: "j3",
  text: "Checksums",
  label: "Checksums",
  tone: "plain",
  marker: "done",
  progress: { label: "Progress of Checksums", fraction: 1 },
  end: { id: "job.remove", label: "Remove Checksums" },
  detail: "Done",
  actions: [{ id: "job.showReport", text: "Report", label: "Report Checksums" }],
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
        onAction={(jobId, actionId) => calls.push(`${actionId} ${jobId}`)}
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
    expect(calls).toEqual(["job.lead j2", "job.remove j2", "job.showReport j3"]);
  });

  it("lists a job's warnings below its detail, also equal ones", () => {
    const partly: JobRowItem = {
      ...report,
      tone: "partial",
      marker: "partial",
      detail: "Done, 2 skipped",
      warnings: ["Skipped a link", "Skipped a link"],
    };
    render(
      <JobsDrawer
        title="Jobs"
        emptyText="No jobs"
        sections={[{ title: "Finished", items: [partly] }]}
        onAction={() => undefined}
      />,
    );
    const row = screen.getByRole("listitem", { name: "Checksums" });
    expect(row.textContent).toMatch(/Done, 2 skipped.*Skipped a linkSkipped a link$/);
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

describe("JobsDrawer by keyboard (m6-accessibility item 1)", () => {
  function renderDrawer(focused: (string | null)[]) {
    render(
      <JobsDrawer
        title="Jobs"
        emptyText="No jobs"
        sections={[
          { title: "Pending", items: [running, failed] },
          { title: "Finished", items: [report] },
        ]}
        onAction={() => undefined}
        onFocusRow={(jobId) => focused.push(jobId)}
      />,
    );
    return (name: string) => screen.getByRole("listitem", { name });
  }

  it("makes the rows one roving tab stop moved by the arrow keys across both groups", () => {
    const focused: (string | null)[] = [];
    const row = renderDrawer(focused);
    expect([row("Copy 2 items"), row("Delete 1 item"), row("Checksums")].map((r) => r.tabIndex)).toEqual([
      0, -1, -1,
    ]);
    row("Copy 2 items").focus();
    fireEvent.keyDown(row("Copy 2 items"), { key: "ArrowDown" });
    expect(row("Delete 1 item").ownerDocument.activeElement).toBe(row("Delete 1 item"));
    fireEvent.keyDown(row("Delete 1 item"), { key: "End" });
    expect(row("Checksums").ownerDocument.activeElement).toBe(row("Checksums"));
    expect([row("Copy 2 items"), row("Delete 1 item"), row("Checksums")].map((r) => r.tabIndex)).toEqual([
      -1, -1, 0,
    ]);
    fireEvent.keyDown(row("Checksums"), { key: "Home" });
    expect(row("Copy 2 items").ownerDocument.activeElement).toBe(row("Copy 2 items"));
    expect(focused).toEqual(["j1", "j2", "j3", "j1"]);
  });

  it("puts only the focused row's buttons in the tab order", () => {
    const row = renderDrawer([]);
    const cancel = within(row("Copy 2 items")).getByRole("button", { name: "Cancel Copy 2 items" });
    const retry = within(row("Delete 1 item")).getByRole("button", { name: "Retry Delete 1 item" });
    const reportButton = within(row("Checksums")).getByRole("button", { name: "Report Checksums" });
    expect([cancel.tabIndex, retry.tabIndex, reportButton.tabIndex]).toEqual([0, -1, -1]);
    act(() => row("Checksums").focus());
    expect([cancel.tabIndex, retry.tabIndex, reportButton.tabIndex]).toEqual([-1, -1, 0]);
  });
});
