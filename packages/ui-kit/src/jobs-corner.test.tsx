// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { Button } from "./button.tsx";
import { CornerPanel } from "./corner-panel.tsx";
import { type JobCardItem, JobCards } from "./job-cards.tsx";
import { JobsIndicator } from "./jobs-indicator.tsx";
import { ProgressBar } from "./progress-bar.tsx";
import { ProgressRing } from "./progress-ring.tsx";
import { ProgressStrip } from "./progress-strip.tsx";
import { UiRoot } from "./ui-root.tsx";

afterEach(cleanup);

describe("ProgressRing", () => {
  it("fills by the fraction and turns while the progress is unknown", () => {
    const { rerender } = render(<ProgressRing fraction={0.4} label="40 %" />);
    const ring = () => screen.getByRole("img", { name: "40 %" });
    expect(ring().innerHTML).toContain('stroke-dasharray="40 100"');
    expect(ring().getAttribute("class")).not.toContain("animate-spin");
    rerender(<ProgressRing label="40 %" />);
    expect(ring().getAttribute("class")).toContain("animate-spin");
    rerender(<ProgressRing fraction={3} label="40 %" />);
    expect(ring().innerHTML).toContain('stroke-dasharray="100 100"');
  });

  it("is hidden from assistive technology without a label", () => {
    render(<ProgressRing fraction={0.4} />);
    expect(screen.queryByRole("img")).toBeNull();
  });
});

describe("ProgressBar", () => {
  it("is a named progress bar with its value in percent, or without one while unknown", () => {
    const { rerender } = render(<ProgressBar label="Progress of Copy" fraction={0.254} />);
    const bar = screen.getByRole("progressbar", { name: "Progress of Copy" });
    expect(bar.getAttribute("aria-valuenow")).toBe("25");
    rerender(<ProgressBar label="Progress of Copy" />);
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBeNull();
  });
});

describe("JobsIndicator", () => {
  it("is named by its label, says what it controls while open and toggles on click", () => {
    const clicks: string[] = [];
    const { rerender } = render(
      <JobsIndicator
        label="Jobs"
        text="Jobs"
        running={false}
        expanded={false}
        controls="panel"
        onClick={() => clicks.push("x")}
      />,
    );
    const button = screen.getByRole("button", { name: "Jobs" });
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(button.getAttribute("aria-controls")).toBeNull();
    fireEvent.click(button);
    expect(clicks).toEqual(["x"]);
    rerender(
      <JobsIndicator
        label="Jobs, 2 running, 40 %"
        text="2"
        running
        fraction={0.4}
        expanded
        controls="panel"
        onClick={() => undefined}
      />,
    );
    const open = screen.getByRole("button", { name: "Jobs, 2 running, 40 %" });
    expect(open.getAttribute("aria-controls")).toBe("panel");
    expect(open.textContent).toBe("2");
  });
});

const card = (id: string, extra: Partial<JobCardItem> = {}): JobCardItem => ({
  id,
  label: `Copy ${id}`,
  status: "Running",
  failed: false,
  showProgress: true,
  fraction: 0.5,
  actions: [{ id: "job.cancel", label: "Cancel", name: `Cancel Copy ${id}` }],
  ...extra,
});

describe("JobCards", () => {
  it("shows each job with its state, progress and actions, and runs them", () => {
    const ran: string[] = [];
    render(
      <JobCards
        label="Job progress"
        progressLabel={(label) => `Progress of ${label}`}
        cards={[
          card("a"),
          card("b", { status: "Failed: disk full", failed: true, showProgress: false, actions: [] }),
        ]}
        onAction={(jobId, actionId) => ran.push(`${jobId} ${actionId}`)}
      />,
    );
    const list = screen.getByRole("region", { name: "Job progress" });
    const a = within(list).getByRole("listitem", { name: "Copy a" });
    expect(within(a).getByRole("progressbar", { name: "Progress of Copy a" })).toBeTruthy();
    fireEvent.click(within(a).getByRole("button", { name: "Cancel Copy a" }));
    expect(ran).toEqual(["a job.cancel"]);
    const b = within(list).getByRole("listitem", { name: "Copy b" });
    expect(b.textContent).toContain("Failed: disk full");
    expect(within(b).queryByRole("progressbar")).toBeNull();
  });

  it("draws a draft's Start as a primary icon button and its X as an icon button", () => {
    const ran: string[] = [];
    const draft = (canPaste: boolean): JobCardItem => ({
      id: "d",
      label: "Copy · a.txt",
      status: "Not started",
      failed: false,
      showProgress: false,
      actions: [
        {
          id: "job.start",
          label: "Start",
          name: "Start Copy · a.txt here",
          primary: true,
          icon: "start",
          disabled: !canPaste,
        },
        { id: "clipboard.clear", label: "Discard", name: "Discard Copy · a.txt", icon: "remove" },
      ],
    });
    const { rerender } = render(
      <JobCards
        label="Job progress"
        progressLabel={(label) => label}
        cards={[draft(true)]}
        onAction={(jobId, actionId) => ran.push(`${jobId} ${actionId}`)}
      />,
    );
    const item = screen.getByRole("listitem", { name: "Copy · a.txt" });
    expect(item.textContent).toContain("Not started");
    // An icon alone; the accessible name and the tooltip say what starts where.
    const start = within(item).getByRole("button", { name: "Start Copy · a.txt here" });
    expect(start.textContent).toBe("");
    expect(start.getAttribute("title")).toBe("Start Copy · a.txt here");
    const discard = within(item).getByRole("button", { name: "Discard Copy · a.txt" });
    expect(discard.textContent).toBe("");
    expect(discard.getAttribute("title")).toBe("Discard Copy · a.txt");
    fireEvent.click(start);
    fireEvent.click(discard);
    expect(ran).toEqual(["d job.start", "d clipboard.clear"]);
    rerender(
      <JobCards
        label="Job progress"
        progressLabel={(label) => label}
        cards={[draft(false)]}
        onAction={() => undefined}
      />,
    );
    expect(screen.getByRole("button", { name: "Start Copy · a.txt here" })).toHaveProperty("disabled", true);
  });

  it('offers "+N more", and shows nothing without cards', () => {
    const opened: string[] = [];
    const { rerender, container } = render(
      <JobCards
        label="Job progress"
        progressLabel={(label) => label}
        cards={[card("a")]}
        more={{ label: "+2 more", onOpen: () => opened.push("panel") }}
        onAction={() => undefined}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "+2 more" }));
    expect(opened).toEqual(["panel"]);
    rerender(
      <JobCards
        label="Job progress"
        progressLabel={(label) => label}
        cards={[]}
        onAction={() => undefined}
      />,
    );
    expect(container.innerHTML).toBe("");
  });
});

describe("ProgressStrip", () => {
  it("is one button named by the progress, with the bar as its picture, that opens the jobs", () => {
    const opened: string[] = [];
    render(
      <ProgressStrip
        label="Jobs, 1 running, 10 %"
        text="1 job running · 10 %"
        fraction={0.1}
        onOpen={() => opened.push("sheet")}
      />,
    );
    const strip = screen.getByRole("button", { name: "Jobs, 1 running, 10 %" });
    expect(strip.getAttribute("aria-haspopup")).toBe("dialog");
    expect(within(strip).queryByRole("progressbar")).toBeNull();
    fireEvent.click(strip);
    expect(opened).toEqual(["sheet"]);
  });

  it("draws no bar while only drafts wait to be pasted", () => {
    render(
      <ProgressStrip
        label="Jobs, 1 waiting to paste"
        text="1 waiting to paste"
        showProgress={false}
        onOpen={() => undefined}
      />,
    );
    const strip = screen.getByRole("button", { name: "Jobs, 1 waiting to paste" });
    expect(within(strip).queryByRole("progressbar", { hidden: true })).toBeNull();
    expect(strip.textContent).toBe("1 waiting to paste");
  });
});

function Corner({ pinned, log }: { readonly pinned: boolean; readonly log: string[] }) {
  const [open, setOpen] = useState(true);
  return (
    <UiRoot input="fine" theme="system">
      <Button>Elsewhere</Button>
      <CornerPanel
        title="Jobs panel"
        open={open}
        pinned={pinned}
        onClose={() => {
          log.push("close");
          setOpen(false);
        }}
        anchor={<Button onClick={() => setOpen((now) => !now)}>Toggle</Button>}
      >
        <section aria-label="Jobs">content</section>
      </CornerPanel>
    </UiRoot>
  );
}

describe("CornerPanel", () => {
  it("rises from its control without taking focus, and closes on Escape while not pinned", () => {
    const log: string[] = [];
    render(<Corner pinned={false} log={log} />);
    const panel = screen.getByRole("region", { name: "Jobs" });
    expect(panel.contains(panel.ownerDocument.activeElement)).toBe(false);
    fireEvent.keyDown(panel, { key: "Escape" });
    expect(log).toEqual(["close"]);
    expect(screen.queryByRole("region", { name: "Jobs" })).toBeNull();
  });

  it("stays open when pinned", () => {
    const log: string[] = [];
    render(<Corner pinned log={log} />);
    fireEvent.keyDown(screen.getByRole("region", { name: "Jobs" }), { key: "Escape" });
    fireEvent.pointerDown(screen.getByRole("button", { name: "Elsewhere" }));
    expect(log).toEqual([]);
    expect(screen.getByRole("region", { name: "Jobs" })).toBeTruthy();
  });

  it("lets its control toggle it", () => {
    const log: string[] = [];
    render(<Corner pinned={false} log={log} />);
    fireEvent.pointerDown(screen.getByRole("button", { name: "Toggle" }));
    fireEvent.click(screen.getByRole("button", { name: "Toggle" }));
    expect(log).toEqual([]);
    expect(screen.queryByRole("region", { name: "Jobs" })).toBeNull();
  });
});
