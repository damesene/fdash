// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createRef, type ReactNode, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Button } from "./button.tsx";
import { PluginFrame } from "./plugin-frame.tsx";
import { UiRoot } from "./ui-root.tsx";
import { focusFrameHeader, ViewerFrame } from "./viewer-frame.tsx";
import { DRAG_REGION, HEADER_HEIGHT, NO_DRAG_REGION, TITLE_BAR_INSETS } from "./window-region.ts";

afterEach(cleanup);

function Harness() {
  const [open, setOpen] = useState(false);
  return (
    <UiRoot input="fine" theme="light">
      <div inert={open}>
        <Button onClick={() => setOpen(true)}>View</Button>
      </div>
      {open ? (
        <ViewerFrame
          form="window"
          active
          title="notes.txt"
          close={{ label: "Close page", onClose: () => setOpen(false) }}
          tools={<Button>Open with</Button>}
        >
          <p>The page</p>
        </ViewerFrame>
      ) : null}
    </UiRoot>
  );
}

describe("ViewerFrame", () => {
  it("is a region named by its heading, not a dialog, with its tools and Close", () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "View" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    const region = screen.getByRole("region", { name: "notes.txt" });
    expect(region.textContent).toContain("The page");
    expect(within(region).getByRole("button", { name: "Open with" })).toBeTruthy();
    expect(within(region).getByRole("button", { name: "Close page" })).toBeTruthy();
  });

  it("has the title bar's height, insets and drag region in its header, but not on its controls", () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "View" }));
    const classes = (element: Element) => element.getAttribute("class")?.split(/\s+/) ?? [];
    const wanted = `${HEADER_HEIGHT} ${TITLE_BAR_INSETS} ${DRAG_REGION}`.split(" ");
    expect(classes(screen.getByRole("banner"))).toEqual(expect.arrayContaining(wanted));
    for (const name of ["Open with", "Close page"])
      expect(classes(screen.getByRole("button", { name }))).toEqual(
        expect.arrayContaining(NO_DRAG_REGION.split(" ")),
      );
  });

  it("is an ordinary row in a panel, tinted while the panel is the active one", () => {
    const header = (active: boolean) => {
      render(
        <ViewerFrame form="panel" active={active} title="a">
          {null}
        </ViewerFrame>,
      );
      const classes = screen.getByRole("banner").getAttribute("class") ?? "";
      cleanup();
      return classes;
    };
    expect(header(true)).not.toContain("app-region");
    expect(header(true)).toContain("bg-pathbar-active-bg");
    expect(header(false)).toContain("bg-pathbar-bg");
  });

  it("tells when the focus left it, not when it moves inside", () => {
    const onBlur = vi.fn();
    render(
      <>
        <ViewerFrame
          form="panel"
          active
          title="a"
          close={{ label: "Close", onClose: () => undefined }}
          onBlur={onBlur}
          tools={<Button>Tool</Button>}
        >
          {null}
        </ViewerFrame>
        <Button>Elsewhere</Button>
      </>,
    );
    const focus = (name: string) => act(() => screen.getByRole("button", { name }).focus());
    focus("Tool");
    focus("Close");
    expect(onBlur).not.toHaveBeenCalled();
    focus("Elsewhere");
    expect(onBlur).toHaveBeenCalledTimes(1);
  });

  it("takes the focus on the last button of its header, or on its heading without one", () => {
    const focused = (tools: ReactNode) => {
      const header = createRef<HTMLElement>();
      render(
        <ViewerFrame form="panel" active title="notes.txt" headerRef={header} tools={tools}>
          {null}
        </ViewerFrame>,
      );
      act(() => {
        if (header.current !== null) focusFrameHeader(header.current);
      });
      const text = screen.getByRole("banner").ownerDocument.activeElement?.textContent;
      cleanup();
      return text;
    };
    expect(focused([<Button key="a">First</Button>, <Button key="b">Last</Button>])).toBe("Last");
    expect(focused(null)).toBe("notes.txt");
  });

  it("offers Retry while its page did not start", () => {
    const onRetry = vi.fn();
    render(
      <ViewerFrame
        form="panel"
        active
        title="notes.txt"
        failure={{ message: "The viewer did not load", retryLabel: "Retry", onRetry }}
      >
        {null}
      </ViewerFrame>,
    );
    expect(screen.getByRole("status").textContent).toContain("The viewer did not load");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

describe("PluginFrame", () => {
  const rect = { x: 10, y: 20, width: 300, height: 200 };
  const frame = (hidden: boolean) => (
    <PluginFrame src="about:blank" label="Text viewer" rect={rect} hidden={hidden} />
  );

  it("shows the page in a sandbox that allows only scripts, named by the viewer", () => {
    render(frame(false));
    const element = screen.getByTestId("viewer-page");
    expect(element.getAttribute("title")).toBe("Text viewer");
    expect(element.getAttribute("sandbox")).toBe("allow-scripts");
    expect(element.getAttribute("referrerpolicy")).toBe("no-referrer");
  });

  it("keeps its element and place while hidden, out of reach", () => {
    const { rerender } = render(frame(false));
    const element = screen.getByTestId("viewer-page");
    const style = element.getAttribute("style");
    rerender(frame(true));
    expect(screen.getByTestId("viewer-page")).toBe(element);
    expect(element.getAttribute("style")).toBe(style);
    expect(element.hasAttribute("inert")).toBe(true);
  });

  it("hands the focus on when Tab leaves the page on either side, and is no Tab stop before", () => {
    const onTabOut = vi.fn();
    render(<PluginFrame src="about:blank" label="a" rect={rect} hidden={false} onTabOut={onTabOut} />);
    const page = screen.getByTestId("viewer-page");
    const guards = screen.getAllByRole("generic").filter((element) => element.tagName === "SPAN");
    expect(guards.map((guard) => guard.tabIndex)).toEqual([-1, -1]);
    act(() => page.focus());
    expect(guards.map((guard) => guard.tabIndex)).toEqual([0, 0]);
    for (const guard of guards) act(() => guard.focus());
    expect(onTabOut).toHaveBeenCalledTimes(2);
  });
});
