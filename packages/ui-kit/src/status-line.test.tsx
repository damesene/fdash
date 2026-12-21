// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { JobsButton } from "./jobs-button.tsx";
import { StatusLine, type StatusLineMessages } from "./status-line.tsx";

afterEach(cleanup);

const count = (
  <p role="status" aria-label="Right panel status" className="m-0">
    8 items
  </p>
);

function renderLine(messages: StatusLineMessages | undefined, calls: string[] = []) {
  render(
    <StatusLine
      count={count}
      {...(messages === undefined ? {} : { messages })}
      end={
        <JobsButton
          text="All jobs"
          name="All jobs (1 running, 1 failed)"
          badges={[
            { count: 3, tone: "default" },
            { count: 1, tone: "danger" },
          ]}
          expanded={false}
          controls="jobs-list"
          onClick={() => calls.push("jobs")}
        />
      }
    />,
  );
  return calls;
}

describe("StatusLine", () => {
  it("shows the count, the message after it and the jobs button with its counts at the end", () => {
    const calls = renderLine({
      label: "Messages",
      note: { kind: "info", text: "Bookmark added." },
      replacesCount: false,
    });
    expect(screen.getByRole("status", { name: "Right panel status" }).textContent).toBe("8 items");
    expect(screen.getByRole("status", { name: "Messages" }).textContent).toBe("Bookmark added.");
    const jobs = screen.getByRole("button", { name: "All jobs (1 running, 1 failed)" });
    expect(jobs.textContent).toContain("All jobs");
    expect(
      within(jobs)
        .getAllByTestId("count-badge")
        .map((badge) => badge.textContent),
    ).toEqual(["3", "1"]);
    expect(jobs.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(jobs);
    expect(calls).toEqual(["jobs"]);
  });

  it("opens an error from a press on it and dismisses it from its X", () => {
    const calls: string[] = [];
    renderLine({
      label: "Messages",
      note: { kind: "error", text: "Copy failed: Permission denied." },
      replacesCount: false,
      onOpen: () => calls.push("open"),
      dismiss: { label: "Dismiss the message", onDismiss: () => calls.push("dismiss") },
    });
    const messages = screen.getByRole("status", { name: "Messages" });
    fireEvent.click(within(messages).getByRole("button", { name: "Copy failed: Permission denied." }));
    fireEvent.click(within(messages).getByRole("button", { name: "Dismiss the message" }));
    expect(calls).toEqual(["open", "dismiss"]);
  });

  it("keeps the messages region while it is empty, and a line without messages has none", () => {
    renderLine({ label: "Messages", note: null, replacesCount: true });
    expect(screen.getByRole("status", { name: "Messages" }).textContent).toBe("");
    cleanup();
    renderLine(undefined);
    expect(screen.queryByRole("status", { name: "Messages" })).toBeNull();
  });
});
