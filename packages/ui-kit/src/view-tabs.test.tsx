// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { ViewTabs } from "./view-tabs.tsx";

afterEach(cleanup);

const TABS = [
  { id: "one", label: "One" },
  { id: "two", label: "Two" },
];

function Example() {
  const [shown, setShown] = useState("one");
  return (
    <ViewTabs label="Views" tabs={TABS} shown={shown} onSelect={setShown}>
      Content of {shown}
    </ViewTabs>
  );
}

describe("ViewTabs", () => {
  it("shows the content of the chosen tab in a panel named after it", () => {
    render(<Example />);
    expect(screen.getByRole("tablist", { name: "Views" })).toBeTruthy();
    expect(screen.getByRole("tabpanel", { name: "One" }).textContent).toBe("Content of one");
    fireEvent.click(screen.getByRole("tab", { name: "Two" }));
    expect(screen.getByRole("tabpanel", { name: "Two" }).textContent).toBe("Content of two");
    expect(screen.getByRole("tab", { name: "Two" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("tab", { name: "One" }).getAttribute("aria-selected")).toBe("false");
  });

  it("moves the focus with the arrow keys and shows nothing by that alone", async () => {
    render(<Example />);
    const one = screen.getByRole("tab", { name: "One" });
    one.focus();
    fireEvent.keyDown(one, { key: "ArrowRight" });
    await waitFor(() =>
      expect(one.ownerDocument.activeElement).toBe(screen.getByRole("tab", { name: "Two" })),
    );
    expect(screen.getByRole("tabpanel", { name: "One" })).toBeTruthy();
  });
});
