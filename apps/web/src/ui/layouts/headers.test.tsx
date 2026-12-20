// @vitest-environment happy-dom
import { headerItems } from "@fdash/web-core";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import type { ComponentType } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { createI18n } from "../../i18n/i18n.ts";
import { renderWithApp } from "../../test-support/render.tsx";
import { DesktopHeader } from "./dual/desktop-header.tsx";
import { headerActions, type JobsToggleState } from "./header-actions.ts";
import type { HeaderModel } from "./layout-props.ts";
import { PhoneHeader } from "./single/phone-header.tsx";

afterEach(cleanup);

const { t } = createI18n();
const jobs: JobsToggleState = { activeJobs: 0, jobsOpen: false, jobsDrawerId: "drawer" };

function model(
  overrides: { readonly disabled?: readonly string[]; readonly jobs?: Partial<JobsToggleState> } = {},
) {
  const ran: string[] = [];
  const header: HeaderModel = {
    notice: null,
    connected: true,
    actions: headerActions(
      t,
      headerItems((id) => !(overrides.disabled ?? []).includes(id)),
      { ...jobs, ...overrides.jobs },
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

  it("names the drawer the jobs toggle controls and counts active jobs (W-13)", () => {
    const { rerender } = renderWithApp(<Header {...model().header} />);
    const toggle = screen.getByRole("button", { name: "Jobs" });
    expect(toggle.getAttribute("aria-controls")).toBe("drawer");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    rerender(<Header {...model({ jobs: { activeJobs: 2, jobsOpen: true } }).header} />);
    const open = screen.getByRole("button", { name: "Jobs (2 active)" });
    expect(open.getAttribute("aria-expanded")).toBe("true");
  });

  it("disables a command that cannot run (upload while one runs) and shows the notice", () => {
    renderWithApp(<Header {...model({ disabled: ["file.upload"] }).header} notice="Uploading 2 files…" />);
    expect(screen.getByRole("button", { name: "Upload" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("status").textContent).toBe("Uploading 2 files…");
  });

  it("offers the same commands by the same names and runs them by id", () => {
    const { header, ran } = model({ jobs: { activeJobs: 3 } });
    renderWithApp(<Header {...header} />);
    for (const name of ["Upload", "Jobs (3 active)", "Bookmarks", "Settings"]) {
      fireEvent.click(screen.getByRole("button", { name }));
    }
    expect(ran).toEqual(["file.upload", "jobs.toggle", "bookmarks.show", "settings.open"]);
    expect(screen.getByRole("button", { name: "Bookmarks" }).getAttribute("aria-haspopup")).toBe("dialog");
  });

  it("says it reconnects while live events do not arrive", () => {
    renderWithApp(<Header {...model().header} connected={false} />);
    expect(screen.getAllByRole("status").map((status) => status.textContent)).toContain(
      "Connection lost, reconnecting…",
    );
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
