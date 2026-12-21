// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { BackEntryProvider } from "./back-entry.tsx";
import { Button } from "./button.tsx";
import { CornerPanel } from "./corner-panel.tsx";
import { type JobCardItem, JobCards } from "./job-cards.tsx";
import { ProgressBar } from "./progress-bar.tsx";
import { UiRoot } from "./ui-root.tsx";

afterEach(cleanup);

describe("ProgressBar", () => {
  it("is a named progress bar with its value in percent, or without one while unknown", () => {
    const { rerender } = render(<ProgressBar label="Progress of Copy" fraction={0.254} />);
    const bar = screen.getByRole("progressbar", { name: "Progress of Copy" });
    expect(bar.getAttribute("aria-valuenow")).toBe("25");
    rerender(<ProgressBar label="Progress of Copy" />);
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBeNull();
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

function Corner({
  pinned,
  log,
  closeOnBack = false,
}: {
  readonly pinned: boolean;
  readonly log: string[];
  readonly closeOnBack?: boolean;
}) {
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
        closeOnBack={closeOnBack}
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

  it("is not modal", () => {
    render(<Corner pinned={false} log={[]} />);
    expect(screen.getByRole("dialog", { name: "Jobs panel" }).getAttribute("aria-modal")).toBeNull();
  });

  it("closes on Back when asked to, and its Back entry goes when it closes another way", () => {
    const live: (() => void)[] = [];
    const add = (onBack: () => void) => {
      live.push(onBack);
      return () => {
        const index = live.indexOf(onBack);
        if (index >= 0) live.splice(index, 1);
      };
    };
    const log: string[] = [];
    render(
      <BackEntryProvider addBackEntry={add}>
        <Corner pinned={false} log={log} closeOnBack />
      </BackEntryProvider>,
    );
    expect(live).toHaveLength(1);
    act(() => live.pop()?.());
    expect(log).toEqual(["close"]);
    expect(screen.queryByRole("region", { name: "Jobs" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Toggle" }));
    expect(live).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Toggle" }));
    expect(live).toHaveLength(0);
  });

  it("leaves Back alone by default", () => {
    const live: (() => void)[] = [];
    render(
      <BackEntryProvider
        addBackEntry={(onBack) => {
          live.push(onBack);
          return () => undefined;
        }}
      >
        <Corner pinned={false} log={[]} />
      </BackEntryProvider>,
    );
    expect(screen.getByRole("region", { name: "Jobs" })).toBeTruthy();
    expect(live).toHaveLength(0);
  });
});
