// @vitest-environment happy-dom
import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { renderWithApp } from "../test-support/render.tsx";
import { AppHeader, type AppHeaderProps } from "./app-header.tsx";

afterEach(cleanup);

const props: AppHeaderProps = {
  notice: null,
  connected: true,
  canUpload: false,
  onUpload: () => undefined,
  activeJobs: 0,
  jobsOpen: false,
  jobsDrawerId: "drawer",
  onToggleJobs: () => undefined,
  onBookmarks: () => undefined,
  settingsDisabled: false,
  onSettings: () => undefined,
};

describe("AppHeader", () => {
  it("names the drawer the jobs toggle controls and counts active jobs (W-13)", () => {
    const { rerender } = renderWithApp(<AppHeader {...props} />);
    const toggle = screen.getByRole("button", { name: "Jobs" });
    expect(toggle.getAttribute("aria-controls")).toBe("drawer");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    rerender(<AppHeader {...props} activeJobs={2} jobsOpen />);
    const open = screen.getByRole("button", { name: "Jobs (2 active)" });
    expect(open.getAttribute("aria-expanded")).toBe("true");
  });

  it("disables upload while it cannot run (an upload is running)", () => {
    renderWithApp(<AppHeader {...props} notice="Uploading 2 files…" />);
    expect(screen.getByRole("button", { name: "Upload" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("status").textContent).toBe("Uploading 2 files…");
  });
});
