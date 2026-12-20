// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Toolbar, ToolbarButton, ToolbarSeparator } from "./toolbar.tsx";

afterEach(cleanup);

function renderToolbar(log: string[]) {
  render(
    <Toolbar label="Selection">
      <ToolbarButton onClick={() => log.push("copy")}>Copy</ToolbarButton>
      <ToolbarButton onClick={() => log.push("cut")} disabled>
        Cut
      </ToolbarButton>
      <ToolbarSeparator />
      <ToolbarButton onClick={() => log.push("delete")} label="Delete selection" variant="danger">
        ×
      </ToolbarButton>
    </Toolbar>,
  );
  return screen.getByRole("toolbar", { name: "Selection" });
}

describe("Toolbar", () => {
  it("is one Tab stop whose arrow keys move between enabled buttons, wrapping", async () => {
    const toolbar = renderToolbar([]);
    const copy = within(toolbar).getByRole("button", { name: "Copy" });
    const del = within(toolbar).getByRole("button", { name: "Delete selection" });
    const active = () => toolbar.ownerDocument.activeElement;
    // Before any focus the toolbar itself is the Tab stop and hands focus to its first button.
    expect(toolbar.getAttribute("tabindex")).toBe("0");
    fireEvent.focus(toolbar);
    expect(active()).toBe(copy);
    expect(copy.getAttribute("tabindex")).toBe("0");
    expect(del.getAttribute("tabindex")).toBe("-1");
    // Radix moves focus in a timeout after the key.
    fireEvent.keyDown(copy, { key: "ArrowRight" });
    await waitFor(() => expect(active()).toBe(del));
    expect(del.getAttribute("tabindex")).toBe("0");
    expect(copy.getAttribute("tabindex")).toBe("-1");
    fireEvent.keyDown(del, { key: "ArrowRight" });
    await waitFor(() => expect(active()).toBe(copy));
    fireEvent.keyDown(copy, { key: "End" });
    await waitFor(() => expect(active()).toBe(del));
  });

  it("runs buttons and not disabled ones", () => {
    const log: string[] = [];
    const toolbar = renderToolbar(log);
    fireEvent.click(within(toolbar).getByRole("button", { name: "Cut" }));
    fireEvent.click(within(toolbar).getByRole("button", { name: "Copy" }));
    fireEvent.click(within(toolbar).getByRole("button", { name: "Delete selection" }));
    expect(log).toEqual(["copy", "delete"]);
    expect(within(toolbar).getByRole("separator")).toBeDefined();
  });
});
