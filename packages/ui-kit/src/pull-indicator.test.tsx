// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { PullIndicator } from "./pull-indicator.tsx";

afterEach(cleanup);

const spinner = () => screen.getByTestId("pull-spinner");

describe("PullIndicator", () => {
  it("says nothing while idle and keeps the live region for later text", () => {
    render(
      <PullIndicator
        label="Pull to refresh"
        phase="idle"
        offset={0}
        rotation={0}
        text="Pull down to refresh"
      />,
    );
    expect(screen.getByRole("status", { name: "Pull to refresh" }).textContent).toBe("");
    expect(spinner().getAttribute("aria-hidden")).toBe("true");
  });

  it("draws the pull through custom properties only and announces the state", () => {
    render(
      <PullIndicator
        label="Pull to refresh"
        phase="armed"
        offset={70}
        rotation={270}
        text="Release to refresh"
      />,
    );
    expect(screen.getByRole("status", { name: "Pull to refresh" }).textContent).toBe("Release to refresh");
    const style = spinner().style;
    expect(style.getPropertyValue("--pull")).toBe("70px");
    expect(style.getPropertyValue("--pull-rotation")).toBe("270deg");
    expect(spinner().getAttribute("data-phase")).toBe("armed");
  });

  it("tells pulling below the threshold from refreshing", () => {
    const { rerender } = render(
      <PullIndicator
        label="Pull to refresh"
        phase="pulling"
        offset={30}
        rotation={120}
        text="Pull down to refresh"
      />,
    );
    expect(spinner().getAttribute("data-phase")).toBe("pulling");
    rerender(
      <PullIndicator label="Pull to refresh" phase="refreshing" offset={48} rotation={0} text="Refreshing" />,
    );
    expect(spinner().getAttribute("data-phase")).toBe("refreshing");
  });
});
