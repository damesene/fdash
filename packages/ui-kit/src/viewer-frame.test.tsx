// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { Button } from "./button.tsx";
import { ViewerFrame } from "./viewer-frame.tsx";
import { DRAG_REGION, HEADER_HEIGHT, NO_DRAG_REGION, TITLE_BAR_INSETS } from "./window-region.ts";

afterEach(cleanup);

function Harness() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>View</Button>
      {open ? (
        <ViewerFrame
          title="notes.txt"
          src="about:blank"
          frameLabel="Text viewer"
          closeLabel="Close viewer"
          onClose={() => setOpen(false)}
          tools={<Button>Open with</Button>}
        />
      ) : null}
    </>
  );
}

describe("ViewerFrame", () => {
  it("shows the page in a sandbox that allows only scripts, named by the viewer", () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "View" }));
    const dialog = screen.getByRole("dialog", { name: "notes.txt" });
    const frame = screen.getByTestId("viewer-page");
    expect(dialog.contains(frame)).toBe(true);
    expect(frame.getAttribute("title")).toBe("Text viewer");
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
    expect(frame.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(screen.getByRole("button", { name: "Open with" })).toBeTruthy();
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

  it("gives the page the focus and returns it on close", async () => {
    render(<Harness />);
    const opener = screen.getByRole("button", { name: "View" });
    opener.focus();
    fireEvent.click(opener);
    await waitFor(() => expect(opener.ownerDocument.activeElement).toBe(screen.getByTestId("viewer-page")));
    fireEvent.click(screen.getByRole("button", { name: "Close viewer" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(opener.ownerDocument.activeElement).toBe(opener));
  });

  it("closes on Escape outside the page", () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "View" }));
    fireEvent.keyDown(screen.getByRole("button", { name: "Close viewer" }), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("offers Retry for a page that did not start, which loads it again in a new frame", () => {
    render(
      <ViewerFrame
        title="notes.txt"
        src="about:blank"
        frameLabel="Text viewer"
        closeLabel="Close viewer"
        onClose={() => undefined}
        failure={{ message: "The viewer did not load", retryLabel: "Retry" }}
      />,
    );
    const first = screen.getByTestId("viewer-page");
    expect(screen.getByRole("status").textContent).toContain("The viewer did not load");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(screen.getByTestId("viewer-page")).not.toBe(first);
  });
});
