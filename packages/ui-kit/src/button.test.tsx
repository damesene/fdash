// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Button } from "./button.tsx";
import { HIT_AREA } from "./hit-area.ts";
import { IconButton } from "./icon-button.tsx";
import { UiRoot } from "./ui-root.tsx";

afterEach(cleanup);

describe("Button", () => {
  it("is a button named by its content that runs onClick and never submits by default", () => {
    const clicks: string[] = [];
    render(<Button onClick={() => clicks.push("save")}>Save</Button>);
    const button = screen.getByRole("button", { name: "Save" });
    expect(button.getAttribute("type")).toBe("button");
    fireEvent.click(button);
    expect(clicks).toEqual(["save"]);
  });

  it("does not run onClick while disabled", () => {
    const clicks: string[] = [];
    render(
      <Button disabled onClick={() => clicks.push("x")}>
        Delete
      </Button>,
    );
    const button = screen.getByRole("button", { name: "Delete" });
    expect(button).toHaveProperty("disabled", true);
    fireEvent.click(button);
    expect(clicks).toEqual([]);
  });

  it("carries the hit-area extension, which the coarse density sizes to 44 px", () => {
    render(
      <UiRoot input="coarse" theme="system">
        <Button variant="primary">Open</Button>
      </UiRoot>,
    );
    const classes = screen.getByRole("button", { name: "Open" }).getAttribute("class") ?? "";
    for (const part of HIT_AREA.split(" ")) expect(classes.split(" ")).toContain(part);
    expect(HIT_AREA).toContain("var(--fd-hit-area)");
  });

  it("renders its child with the button classes when asChild is set", () => {
    render(
      <Button asChild variant="ghost">
        <a href="/help">Help</a>
      </Button>,
    );
    const link = screen.getByRole("link", { name: "Help" });
    expect(screen.queryByRole("button")).toBeNull();
    expect(link.getAttribute("class")).toContain("after:content-['']");
  });
});

describe("IconButton", () => {
  it("is named by its label, not by the icon", () => {
    const clicks: string[] = [];
    render(
      <IconButton label="Close tab" onClick={() => clicks.push("close")}>
        ×
      </IconButton>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Close tab" }));
    expect(clicks).toEqual(["close"]);
  });
});

describe("IconButton tooltip", () => {
  it("shows its name after a long touch and swallows that click; a short tap clicks", async () => {
    vi.useFakeTimers();
    try {
      const clicks: string[] = [];
      render(
        <IconButton label="Delete" onClick={() => clicks.push("delete")}>
          ×
        </IconButton>,
      );
      const button = screen.getByRole("button", { name: "Delete" });
      expect(button.textContent).toBe("×");
      fireEvent.pointerDown(button, { pointerType: "touch" });
      fireEvent.pointerUp(button, { pointerType: "touch" });
      fireEvent.click(button);
      fireEvent.pointerDown(button, { pointerType: "touch" });
      await act(() => vi.advanceTimersByTimeAsync(600));
      expect(button.textContent).toContain("Delete");
      fireEvent.pointerUp(button, { pointerType: "touch" });
      fireEvent.click(button);
      expect(clicks).toEqual(["delete"]);
      await act(() => vi.advanceTimersByTimeAsync(2000));
      expect(button.textContent).not.toContain("Delete");
    } finally {
      vi.useRealTimers();
    }
  });
});
