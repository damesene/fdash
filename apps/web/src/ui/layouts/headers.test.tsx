// @vitest-environment happy-dom
import { FILE_COMMANDS, headerItems, JOB_COMMANDS, type JobsSummary, SHELL_COMMANDS } from "@fdash/web-core";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import type { ComponentType } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { createI18n } from "../../i18n/i18n.ts";
import { renderWithApp } from "../../test-support/render.tsx";
import { iconOf } from "../command-icon.ts";
import { DesktopHeader } from "./dual/desktop-header.tsx";
import { headerActions } from "./header-actions.ts";
import type { HeaderModel } from "./layout-props.ts";
import { PhoneHeader } from "./single/phone-header.tsx";

afterEach(cleanup);

const { t } = createI18n();
function model(
  overrides: {
    readonly disabled?: readonly string[];
    readonly jobs?: JobsSummary;
    readonly jobsOpen?: boolean;
  } = {},
) {
  const ran: string[] = [];
  const header: HeaderModel = {
    notice: null,
    connected: true,
    actions: headerActions(
      t,
      headerItems((id) => !(overrides.disabled ?? []).includes(id), overrides.jobs),
      (id) => ({
        label: id,
        icon: iconOf(
          [...SHELL_COMMANDS, ...FILE_COMMANDS, ...JOB_COMMANDS].find((command) => command.id === id),
        ),
      }),
      (id) =>
        id === "jobs.toggle" ? { expanded: overrides.jobsOpen === true, controls: "jobs-list" } : undefined,
    ),
    run: (id) => void ran.push(id),
  };
  return { header, ran };
}

const HEADERS: readonly (readonly [string, ComponentType<HeaderModel>])[] = [
  ["DesktopHeader", DesktopHeader],
  ["PhoneHeader", PhoneHeader],
];

describe.each(HEADERS)("%s", (_name, Header) => {
  it("is headed by the app's name, next to the app icon", () => {
    renderWithApp(<Header {...model().header} />);
    expect(screen.getByRole("heading", { level: 1, name: "fdash" })).toBeTruthy();
  });

  it("disables a command that cannot run (upload while one runs) and shows the notice", () => {
    renderWithApp(<Header {...model({ disabled: ["file.upload"] }).header} notice="Uploading 2 files…" />);
    expect(screen.getByRole("button", { name: "Upload" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("status").textContent).toBe("Uploading 2 files…");
  });

  it("offers the same commands by the same names and runs them by id", () => {
    const { header, ran } = model();
    renderWithApp(<Header {...header} />);
    for (const name of ["Upload", "Settings"]) {
      fireEvent.click(screen.getByRole("button", { name }));
    }
    expect(ran).toEqual(["file.upload", "settings.open"]);
  });

  it("has no Bookmarks button, and no Jobs button while the jobs list holds nothing", () => {
    renderWithApp(<Header {...model({ jobs: { active: 0, queued: 0, waiting: 0, failed: 0 } }).header} />);
    expect(screen.queryByRole("button", { name: "Bookmarks" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Jobs/ })).toBeNull();
  });

  it("shows a Jobs button with its counts while jobs run, wait or failed, and opens the jobs", () => {
    const { header, ran } = model({ jobs: { active: 2, queued: 1, waiting: 1, failed: 1 } });
    renderWithApp(<Header {...header} />);
    const jobs = screen.getByRole("button", {
      name: "Jobs (1 running, 1 queued, 1 waiting to paste, 1 failed)",
    });
    expect(jobs.getAttribute("aria-expanded")).toBe("false");
    // One count of what runs, is queued or waits; failed jobs apart, in the danger colour.
    const badges = within(jobs).getAllByTestId("count-badge");
    expect(badges.map((badge) => [badge.textContent, badge.getAttribute("data-tone")])).toEqual([
      ["3", "default"],
      ["1", "danger"],
    ]);
    fireEvent.click(jobs);
    expect(ran).toEqual(["jobs.toggle"]);
  });

  it("names the jobs list its Jobs button opens while it is open", () => {
    renderWithApp(
      <Header {...model({ jobs: { active: 1, queued: 1, waiting: 0, failed: 0 }, jobsOpen: true }).header} />,
    );
    const jobs = screen.getByRole("button", { name: "Jobs (1 queued)" });
    expect(jobs.getAttribute("aria-expanded")).toBe("true");
    expect(jobs.getAttribute("aria-controls")).toBe("jobs-list");
  });

  it("says it reconnects while live events do not arrive", () => {
    renderWithApp(<Header {...model().header} connected={false} />);
    expect(screen.getAllByRole("status").map((status) => status.textContent)).toContain(
      "Connection lost, reconnecting…",
    );
  });
});

describe("the desktop header's commands", () => {
  it("draw the command's icon before the text, decorative (M4-27)", () => {
    renderWithApp(<DesktopHeader {...model().header} />);
    for (const name of ["Upload", "Settings"]) {
      const button = screen.getByRole("button", { name });
      expect(button.textContent).toBe(name);
      expect(within(button).getByTestId("leading-icon").getAttribute("aria-hidden")).toBe("true");
    }
  });
});

describe("the app icon", () => {
  it("stands before the title on desktop, decorative", () => {
    renderWithApp(<DesktopHeader {...model().header} />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("fdash");
    expect(screen.queryByRole("img", { name: "fdash" })).toBeNull();
  });

  it("is the title on a phone, named fdash", () => {
    renderWithApp(<PhoneHeader {...model().header} />);
    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading.textContent).toBe("");
    expect(within(heading).getByRole("img", { name: "fdash" })).toBeTruthy();
  });
});
