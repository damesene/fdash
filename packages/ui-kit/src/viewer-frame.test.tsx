// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Button } from "./button.tsx";
import { PluginFrame } from "./plugin-frame.tsx";
import { UiRoot } from "./ui-root.tsx";
import { ViewerFrame } from "./viewer-frame.tsx";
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
          title="notes.txt"
          closeLabel="Close viewer"
          onClose={() => setOpen(false)}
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
    expect(within(region).getByRole("button", { name: "Close viewer" })).toBeTruthy();
  });

  it("has the title bar's height, insets and drag region in its header, but not on its controls", () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "View" }));
    const classes = (element: Element) => element.getAttribute("class")?.split(/\s+/) ?? [];
    const wanted = `${HEADER_HEIGHT} ${TITLE_BAR_INSETS} ${DRAG_REGION}`.split(" ");
    expect(classes(screen.getByRole("banner"))).toEqual(expect.arrayContaining(wanted));
    for (const name of ["Open with", "Close viewer"])
      expect(classes(screen.getByRole("button", { name }))).toEqual(
        expect.arrayContaining(NO_DRAG_REGION.split(" ")),
      );
  });

  it("gives the focus back to where it was once it is closed", async () => {
    render(<Harness />);
    const opener = screen.getByRole("button", { name: "View" });
    opener.focus();
    fireEvent.click(opener);
    const close = screen.getByRole("button", { name: "Close viewer" });
    close.focus();
    fireEvent.click(close);
    expect(screen.queryByRole("region")).toBeNull();
    await waitFor(() => expect(opener.ownerDocument.activeElement).toBe(opener));
  });

  it("offers Retry while its page did not start", () => {
    const onRetry = vi.fn();
    render(
      <ViewerFrame
        title="notes.txt"
        closeLabel="Close viewer"
        onClose={() => undefined}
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
});
