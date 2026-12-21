// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { type JobItem, JobsDrawer } from "./jobs-drawer.tsx";

afterEach(cleanup);

const running: JobItem = {
  id: "j1",
  label: "Copy 2 items",
  status: "Running",
  fraction: 0.25,
  showProgress: true,
  detail: "a.mkv",
  actions: [{ id: "cancel", label: "Cancel", name: "Cancel Copy 2 items" }],
};

describe("JobsDrawer", () => {
  it("lists jobs with their state and progress, and runs their actions", () => {
    const actions: string[] = [];
    render(
      <JobsDrawer
        id="drawer"
        title="Jobs"
        emptyText="No jobs"
        progressLabel={(label) => `Progress of ${label}`}
        items={[
          running,
          {
            ...running,
            id: "j2",
            label: "Delete 1 item",
            status: "Failed",
            showProgress: false,
            actions: [],
          },
        ]}
        onAction={(jobId, actionId) => actions.push(`${jobId} ${actionId}`)}
      />,
    );
    const drawer = screen.getByRole("region", { name: "Jobs" });
    expect(drawer.id).toBe("drawer");
    const job = within(drawer).getByRole("listitem", { name: "Copy 2 items" });
    expect(
      within(job)
        .getByRole("progressbar", { name: "Progress of Copy 2 items" })
        .getAttribute("aria-valuenow"),
    ).toBe("25");
    expect(job.textContent).toContain("Running");
    // The button reads "Cancel"; its accessible name says which job it cancels.
    const cancel = within(job).getByRole("button", { name: "Cancel Copy 2 items" });
    expect(cancel.textContent).toBe("Cancel");
    fireEvent.click(cancel);
    expect(actions).toEqual(["j1 cancel"]);
    const failed = within(drawer).getByRole("listitem", { name: "Delete 1 item" });
    expect(within(failed).queryByRole("progressbar")).toBeNull();
  });

  it("says so when there are no jobs", () => {
    render(
      <JobsDrawer
        title="Jobs"
        emptyText="No jobs"
        progressLabel={(l) => l}
        items={[]}
        onAction={() => undefined}
      />,
    );
    const drawer = screen.getByRole("region", { name: "Jobs" });
    expect(drawer.textContent).toContain("No jobs");
    expect(within(drawer).queryByRole("listitem")).toBeNull();
  });
});
